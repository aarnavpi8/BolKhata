output "ip" {
  description = "Elastic IP of the VM (static)."
  value       = aws_eip.galla.public_ip
}

output "url" {
  description = "Open this. HTTPS (needed for the mic, camera and Google login)."
  value       = "https://${local.domain}"
}

output "instance_id" {
  value = aws_instance.galla.id
}

output "add_a_key" {
  description = "Example: store an API key. Names: /galla/LLM_PROVIDER, LLM_API_KEY, WISPR_API_KEY, FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID, FIREBASE_APP_ID."
  value       = "aws ssm put-parameter --region ${var.region} --type SecureString --overwrite --name /galla/LLM_API_KEY --value YOUR-KEY"
}

output "redeploy" {
  description = "Pull latest code + keys and restart the app on the VM (no SSH needed)."
  value       = "aws ssm send-command --region ${var.region} --instance-ids ${aws_instance.galla.id} --document-name AWS-RunShellScript --parameters commands=/opt/galla/deploy/aws/redeploy.sh --query Command.CommandId --output text"
}

output "shell" {
  description = "Open a shell on the VM (needs the Session Manager plugin for the AWS CLI)."
  value       = "aws ssm start-session --region ${var.region} --target ${aws_instance.galla.id}"
}

output "startup_log" {
  description = "First boot takes ~5-8 minutes (Docker install + build). Log on the VM: /var/log/galla-deploy.log"
  value       = "aws ssm send-command --region ${var.region} --instance-ids ${aws_instance.galla.id} --document-name AWS-RunShellScript --parameters commands='tail -n 40 /var/log/galla-deploy.log' --query Command.CommandId --output text"
}
