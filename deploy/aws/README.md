# BolKhata on AWS

One EC2 VM in Mumbai (`ap-south-1`) runs the same `docker compose` app the judges start, with
nginx in front (rate limits, security headers, HTTPS) and certbot for a free Let's Encrypt
certificate. It is the AWS twin of [`deploy/gcp`](../gcp/README.md) and reuses that folder's
nginx config and compose overlay.

What Terraform creates:

- `t3.medium` Ubuntu 24.04 VM, 30 GB encrypted gp3 disk, IMDSv2 only, 2 GB swap.
- An **Elastic IP** (static), and a free domain `<ip>.sslip.io` that points at it (or your own, `-var domain=…`).
- A security group open only on 80 and 443. **No SSH**: you get a shell through SSM Session Manager.
- An IAM role that may only read the SSM parameters under `/galla/*` (and use SSM for access).

Cost: about US$35 a month (t3.medium on demand + disk + Elastic IP), less with a t3.small.

## Deploy

Needs Terraform ≥ 1.5 and the AWS CLI signed in (`aws login` or `aws configure`).

- Signed in with `aws login`? Terraform can't read that session yet. Hand it short-lived keys
  first: `eval "$(aws configure export-credentials --format env)"` (bash).
- Account on the AWS **free plan**? Only free-tier types are allowed: put
  `instance_type = "c7i-flex.large"` in `terraform.tfvars` (2 vCPU, 4 GB; git-ignored).
- Git Bash on Windows rewrites `/galla/...` into a Windows path: `export MSYS_NO_PATHCONV=1`.

```bash
cd deploy/aws
terraform init
terraform apply            # region: -var region=ap-south-1 (default)
```

The first boot installs Docker and builds the images: give it 5–8 minutes, then open the `url`
output. HTTPS starts with a self-signed stand-in and switches to the real certificate by itself
a minute or two after the site is reachable.

The VM clones `repo_url` / `branch` from GitHub, so push your code before deploying.

## Keys (optional)

The app runs without any key. To turn features on, store each key in SSM Parameter Store as a
SecureString, then redeploy:

```bash
aws ssm put-parameter --region ap-south-1 --type SecureString --overwrite --name /galla/LLM_PROVIDER --value gemini
aws ssm put-parameter --region ap-south-1 --type SecureString --overwrite --name /galla/LLM_API_KEY --value YOUR-KEY
```

Names: `LLM_PROVIDER`, `LLM_API_KEY`, `WISPR_API_KEY`, `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`,
`FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`. Values never go into Terraform state or git.
For Google login, also add the site's domain under Firebase → Authentication → Authorized domains.

## Update the running app

Commit and push to the branch, then run the `redeploy` output (SSM send-command, no SSH):

```bash
terraform output -raw redeploy | sh      # or paste it into PowerShell
```

It pulls the latest code and keys and rebuilds. Shell on the VM: `terraform output -raw shell`
(needs the AWS CLI Session Manager plugin). Log: `/var/log/galla-deploy.log`.

## Remove everything

```bash
terraform destroy
```
