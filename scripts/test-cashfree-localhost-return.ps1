[CmdletBinding()]
param(
  [switch]$ShowPaymentSessionId
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

$expectedReturnUrl = 'http://localhost:3000/subscription?payment_return=1'
$endpoint = 'https://sandbox.cashfree.com/pg/orders'
$apiVersion = '2026-01-01'

# Read only process-scoped values. Never echo request headers or credentials.
$appId = [Environment]::GetEnvironmentVariable('CASHFREE_APP_ID', 'Process')
$secretKey = [Environment]::GetEnvironmentVariable('CASHFREE_SECRET_KEY', 'Process')
if ([string]::IsNullOrWhiteSpace($appId) -or [string]::IsNullOrWhiteSpace($secretKey)) {
  Write-Output 'INCONCLUSIVE: Set CASHFREE_APP_ID and CASHFREE_SECRET_KEY as temporary process environment variables, then run this script again.'
  return
}
if (-not $appId.StartsWith('TEST', [System.StringComparison]::OrdinalIgnoreCase)) {
  Write-Output 'STOPPED: CASHFREE_APP_ID does not look like a Sandbox App ID. No request was sent.'
  return
}

$attemptId = [Guid]::NewGuid().ToString('N')
$orderId = "hr_local_return_$(Get-Date -Format 'yyyyMMddHHmmss')_$($attemptId.Substring(0, 12))"
$requestId = [Guid]::NewGuid().ToString()
$idempotencyKey = [Guid]::NewGuid().ToString()
$payload = @{
  order_id = $orderId
  order_amount = 1.00
  order_currency = 'INR'
  customer_details = @{
    customer_id = "hostelrr_local_$($attemptId.Substring(0, 12))"
    customer_phone = '9999999999'
  }
  order_meta = @{
    return_url = $expectedReturnUrl
  }
} | ConvertTo-Json -Depth 5 -Compress

$client = [System.Net.Http.HttpClient]::new()
$request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post, $endpoint)
$response = $null
$request.Headers.Add('x-client-id', $appId)
$request.Headers.Add('x-client-secret', $secretKey)
$request.Headers.Add('x-api-version', $apiVersion)
$request.Headers.Add('x-request-id', $requestId)
$request.Headers.Add('x-idempotency-key', $idempotencyKey)
$request.Content = [System.Net.Http.StringContent]::new($payload, [System.Text.Encoding]::UTF8, 'application/json')

try {
  $response = $client.SendAsync($request).GetAwaiter().GetResult()
  $statusCode = [int]$response.StatusCode
  $responseBody = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  $result = $null
  try { $result = $responseBody | ConvertFrom-Json } catch { }

  if ($response.IsSuccessStatusCode -and $result.order_id -eq $orderId -and $result.payment_session_id) {
    Write-Output "ACCEPTED: Cashfree Sandbox accepted the localhost return_url (HTTP $statusCode)."
    Write-Output "Order ID: $orderId"
    Write-Output "Order status: $($result.order_status)"
    Write-Output "Return URL: $expectedReturnUrl"
    if ($ShowPaymentSessionId) {
      Write-Output "Payment session ID: $($result.payment_session_id)"
    }
    Write-Output 'This is a Sandbox order only; no payment was initiated.'
    return
  }

  $errorMessage = [string]$result.message
  if ($statusCode -ge 400 -and $errorMessage -match '(?i)bad url') {
    Write-Output "REJECTED: Cashfree Sandbox rejected the localhost return_url (HTTP $statusCode; code=$($result.code))."
    return
  }

  Write-Output "INCONCLUSIVE: Cashfree returned HTTP $statusCode (type=$($result.type); code=$($result.code)). This does not establish that localhost was rejected."
  return
}
catch {
  # Print neither the exception text nor request details: HTTP exceptions may contain sensitive context.
  $rootException = $_.Exception
  while ($rootException.InnerException) { $rootException = $rootException.InnerException }
  $safeMessage = [string]$rootException.Message
  foreach ($sensitiveValue in @($appId, $secretKey)) {
    if (-not [string]::IsNullOrEmpty($sensitiveValue)) {
      $safeMessage = $safeMessage.Replace($sensitiveValue, '[REDACTED]')
    }
  }
  Write-Output "INCONCLUSIVE: The Sandbox API request failed before a response was classified ($($rootException.GetType().Name): $safeMessage)"
  return
}
finally {
  if ($response) { $response.Dispose() }
  $request.Dispose()
  $client.Dispose()
  $appId = $null
  $secretKey = $null
}
