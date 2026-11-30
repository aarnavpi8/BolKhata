variable "region" {
  description = "AWS region. ap-south-1 is Mumbai, closest to the shops."
  type        = string
  default     = "ap-south-1"
}

variable "instance_type" {
  description = "t3.medium (2 vCPU, 4 GB) builds the Next.js image comfortably. t3.small needs the swap file and is slow."
  type        = string
  default     = "t3.medium"
}

variable "disk_gb" {
  type    = number
  default = 30
}

variable "repo_url" {
  description = "Public git repo the VM clones."
  type        = string
  default     = "https://github.com/aarnavpi8/Wispr-Galla.git"
}

variable "branch" {
  type    = string
  default = "main"
}

variable "domain" {
  description = "Your own domain pointed at the Elastic IP (A record). Empty = free <ip>.sslip.io domain."
  type        = string
  default     = ""
}
