$base = "http://127.0.0.1:43127/api/v1"

$help = Invoke-RestMethod -Uri "$base/help"

$help

"User section"
$help.Contains("User section")
"service_account"
$help.Contains("service_account")
"registered_for_approval"
$help.Contains("registered_for_approval")
"PROJECT_COORDINATOR_DEMO_REVIEWER_TOKEN"
$help.Contains("PROJECT_COORDINATOR_DEMO_REVIEWER_TOKEN")
"work-items"
$help.Contains("work-items")
"test-runs"
$help.Contains("test-runs")
"implementation_changed"
$help.Contains("implementation_changed")