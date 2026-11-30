# BolKhata on AWS: one EC2 VM in Mumbai running the same Docker Compose app as the judges,
# behind nginx (rate limits, security headers) with a free Let's Encrypt certificate.
# Same shape as deploy/gcp: it reuses that folder's nginx config and compose overlay.
#
#   terraform init
#   terraform apply
#
# Keys live in SSM Parameter Store (SecureString, /galla/<NAME>), added outside Terraform,
# so they never end up in Terraform state or in git. No SSH: shell access is SSM Session Manager.

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { app = "galla" }
  }
}

locals {
  name   = "galla"
  domain = var.domain != "" ? var.domain : "${replace(aws_eip.galla.public_ip, ".", "-")}.sslip.io"

  # Every key the app understands (see .env.example). The VM reads /galla/<NAME>;
  # a missing parameter just leaves that feature off.
  secrets = [
    "LLM_PROVIDER",
    "LLM_API_KEY",
    "WISPR_API_KEY",
    "FIREBASE_API_KEY",
    "FIREBASE_AUTH_DOMAIN",
    "FIREBASE_PROJECT_ID",
    "FIREBASE_APP_ID",
  ]
}

data "aws_caller_identity" "me" {}

# Latest Ubuntu 24.04 LTS (comes with the SSM agent).
data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id"
}

# --- Network: the default VPC, open only on 80/443 ----------------------------------------------

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}

resource "aws_security_group" "web" {
  name        = "${local.name}-web"
  description = "BolKhata: HTTP/HTTPS in; everything out. No SSH (use SSM)."
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "HTTP (redirect to HTTPS and Lets Encrypt checks)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# Static public IP: stays the same across reboots and redeploys.
resource "aws_eip" "galla" {
  domain = "vpc"
  tags   = { Name = local.name }
}

# --- Identity for the VM: SSM shell access + read only /galla/* parameters -------------------------

resource "aws_iam_role" "vm" {
  name = "${local.name}-vm"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm_core" {
  role       = aws_iam_role.vm.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "read_keys" {
  name = "${local.name}-read-keys"
  role = aws_iam_role.vm.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:GetParameters"]
        Resource = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.me.account_id}:parameter/galla/*"
      },
      {
        # SecureString parameters use the AWS-managed SSM key.
        Effect    = "Allow"
        Action    = "kms:Decrypt"
        Resource  = "*"
        Condition = { StringEquals = { "kms:ViaService" = "ssm.${var.region}.amazonaws.com" } }
      },
    ]
  })
}

resource "aws_iam_instance_profile" "vm" {
  name = "${local.name}-vm"
  role = aws_iam_role.vm.name
}

# --- The VM ------------------------------------------------------------------------------------------

resource "aws_instance" "galla" {
  ami                    = data.aws_ssm_parameter.ubuntu.value
  instance_type          = var.instance_type
  subnet_id              = sort(data.aws_subnets.default.ids)[0]
  vpc_security_group_ids = [aws_security_group.web.id]
  iam_instance_profile   = aws_iam_instance_profile.vm.name

  root_block_device {
    volume_size = var.disk_gb
    volume_type = "gp3"
    encrypted   = true
  }

  metadata_options {
    http_tokens   = "required" # IMDSv2 only
    http_endpoint = "enabled"
  }

  user_data = replace(templatefile("${path.module}/startup.sh.tpl", {
    repo    = var.repo_url
    branch  = var.branch
    domain  = local.domain
    region  = var.region
    secrets = join(" ", local.secrets)
  }), "\r", "") # a Windows checkout may add CRs; bash on the VM needs LF

  # A new AMI or startup script shouldn't replace the running VM; run redeploy.sh instead.
  lifecycle {
    ignore_changes = [ami, user_data]
  }

  tags = { Name = local.name }

  depends_on = [aws_iam_role_policy.read_keys, aws_iam_role_policy_attachment.ssm_core]
}

resource "aws_eip_association" "galla" {
  instance_id   = aws_instance.galla.id
  allocation_id = aws_eip.galla.id
}
