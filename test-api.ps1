$BASE = "http://localhost:8787"
$script:PASS = 0
$script:FAIL = 0

function Test-Case($name, $scriptblock) {
    Write-Host ("`n=== TEST: " + $name + " ===") -ForegroundColor Cyan
    try {
        $result = & $scriptblock
        if ($result -eq $null -or $result -eq $true) {
            Write-Host "PASS" -ForegroundColor Green
            $script:PASS++
        } else {
            Write-Host ("FAIL: " + $result) -ForegroundColor Red
            $script:FAIL++
        }
    } catch {
        Write-Host ("FAIL exception: " + $_.Exception.Message) -ForegroundColor Red
        $script:FAIL++
    }
}

function hdr($role) {
    switch ($role) {
        'agent' { return @{
            'X-User-ID'='agent-1';
            'X-User-Name'='ZhangSan';
            'X-User-Role'='agent'
        } }
        'agent2' { return @{
            'X-User-ID'='agent-2';
            'X-User-Name'='LiSi';
            'X-User-Role'='agent'
        } }
        'super' { return @{
            'X-User-ID'='super-1';
            'X-User-Name'='AdminZhao';
            'X-User-Role'='supervisor'
        } }
        default { return @{} }
    }
}

$global:queryCode = $null
$global:ticketId = $null

Write-Host "`n`n========== Ticket System API Verification Tests ==========" -ForegroundColor Magenta

Test-Case "Health check" {
    $r = Invoke-RestMethod "$BASE/api/health"
    return ($r.ok -eq $true)
}

Test-Case "Submit ticket succeeds" {
    $b = @{
        title = "Login Failure"
        description = "Cannot login even with correct password"
        contact_email = "user1@test.com"
        attachments = @(@{ filename = "screenshot.png"; size = 102400; mime_type = "image/png" })
    } | ConvertTo-Json -Depth 5
    $r = Invoke-RestMethod "$BASE/api/tickets" -Method POST -Body $b -ContentType "application/json"
    if (-not $r.query_code -or -not $r.id) { return "Missing fields" }
    if (-not $r.query_code.StartsWith("TK-")) { return "Wrong format: $($r.query_code)" }
    $global:queryCode = $r.query_code
    $global:ticketId = $r.id
    return $true
}

Test-Case "Submit second ticket (duplicate email)" {
    $b = @{
        title = "Forgot password"
        description = "Cannot reset password"
        contact_email = "user1@test.com"
    } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets" -Method POST -Body $b -ContentType "application/json"
    return ($null -ne $r.query_code)
}

Test-Case "Submit third ticket" {
    $b = @{
        title = "Payment issue"
        description = "Payment went through but order not updated"
        contact_email = "user2@test.com"
    } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets" -Method POST -Body $b -ContentType "application/json"
    return ($null -ne $r.query_code)
}

Test-Case "Valid query code returns ticket" {
    $r = Invoke-RestMethod "$BASE/api/tickets/query/$global:queryCode"
    if (-not $r.ticket) { return "No ticket" }
    if ($r.ticket.query_code -ne $global:queryCode) { return "Wrong code" }
    if ($r.ticket.status -ne 'new') { return "Wrong status: $($r.ticket.status)" }
    if ($r.attachments.Count -lt 1) { return "Missing attachments" }
    if (-not $r.timeline -or $r.timeline.Count -lt 1) { return "Missing timeline" }
    return $true
}

Test-Case "Invalid query code returns 404" {
    try {
        $r = Invoke-RestMethod "$BASE/api/tickets/query/TK-INVALID1"
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -eq 404) { return $true }
        return "Expected 404, got $sc"
    }
}

Test-Case "Guest cannot list tickets (403)" {
    try {
        $r = Invoke-RestMethod "$BASE/api/tickets" -Headers (hdr 'guest')
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -eq 403) { return $true }
        return "Expected 403, got $sc"
    }
}

Test-Case "Guest cannot add internal note (403) - unauthorized" {
    try {
        $b = @{ content = "Unauthorized note"; is_internal = $true } | ConvertTo-Json
        $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/notes" -Method POST -Headers @{} -Body $b -ContentType "application/json"
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -eq 403) { return $true }
        return "Expected 403, got $sc"
    }
}

Test-Case "Agent can list tickets" {
    $r = Invoke-RestMethod "$BASE/api/tickets" -Headers (hdr 'agent')
    if ($r.Count -lt 2) { return "Expected >= 2, got $($r.Count)" }
    return $true
}

Test-Case "Agent assigns ticket" {
    $b = @{ assigned_to = 'agent-2'; assignee_name = 'LiSi' } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/assign" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    if ($detail.ticket.assigned_to -ne 'agent-2') { return "Assign failed: $($detail.ticket.assigned_to)" }
    return $true
}

Test-Case "Agent changes priority" {
    $b = @{ priority = 'high' } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/priority" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    if ($detail.ticket.priority -ne 'high') { return "Priority wrong: $($detail.ticket.priority)" }
    return $true
}

Test-Case "Illegal transition: new -> resolved blocked (400)" {
    try {
        $b = @{ status = 'resolved' } | ConvertTo-Json
        $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -ne 400) { return "Expected 400, got $sc" }
        return $true
    }
}

Test-Case "Illegal transition: new -> closed blocked (400)" {
    try {
        $b = @{ status = 'closed' } | ConvertTo-Json
        $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -eq 400) { return $true }
        return "Expected 400, got $sc"
    }
}

Test-Case "Valid transition: new -> in_progress" {
    $b = @{ status = 'in_progress' } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    return ($detail.ticket.status -eq 'in_progress')
}

Test-Case "Valid transition: in_progress -> waiting_user" {
    $b = @{ status = 'waiting_user' } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    return ($detail.ticket.status -eq 'waiting_user')
}

Test-Case "Internal note not visible to guest" {
    $b = @{ content = "Internal: contacted dev team"; is_internal = $true } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/notes" -Method POST -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $agentView = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    $guestView = Invoke-RestMethod "$BASE/api/tickets/query/$global:queryCode"
    $intCount = ($agentView.timeline | Where-Object { $_.is_internal -eq $true }).Count
    $guestInt = ($guestView.timeline | Where-Object { $_.is_internal -eq $true }).Count
    if ($intCount -lt 1) { return "Agent cannot see internal" }
    if ($guestInt -ne 0) { return "Guest can see internal!" }
    return $true
}

Test-Case "Public reply visible to guest" {
    $b = @{ content = "Hello, we are fixing this"; is_internal = $false } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/notes" -Method POST -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $guestView = Invoke-RestMethod "$BASE/api/tickets/query/$global:queryCode"
    $replyCount = ($guestView.timeline | Where-Object { $_.type -eq 'reply' }).Count
    return ($replyCount -ge 1)
}

Test-Case "Two timelines separated correctly" {
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    $total = $detail.timeline.Count
    $int = ($detail.timeline | Where-Object { $_.is_internal }).Count
    $pub = ($detail.timeline | Where-Object { -not $_.is_internal }).Count
    if ($total -ne ($int + $pub)) { return "Mismatch: total=$total int=$int pub=$pub" }
    if ($int -lt 1) { return "No internal" }
    if ($pub -lt 3) { return "Not enough public" }
    return $true
}

Test-Case "Valid transition: waiting_user -> resolved" {
    $b = @{ status = 'resolved' } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    return ($detail.ticket.status -eq 'resolved')
}

Test-Case "Valid transition: resolved -> closed" {
    $b = @{ status = 'closed' } | ConvertTo-Json
    $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
    Start-Sleep -Milliseconds 250
    $detail = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId" -Headers (hdr 'agent')
    return ($detail.ticket.status -eq 'closed')
}

Test-Case "Illegal transition: closed -> in_progress blocked (400)" {
    try {
        $b = @{ status = 'in_progress' } | ConvertTo-Json
        $r = Invoke-RestMethod "$BASE/api/tickets/$global:ticketId/status" -Method PATCH -Headers (hdr 'agent') -Body $b -ContentType "application/json"
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -eq 400) { return $true }
        return "Expected 400, got $sc"
    }
}

Test-Case "Filter list by status=closed" {
    $r = Invoke-RestMethod "$BASE/api/tickets?status=closed" -Headers (hdr 'agent')
    if ($r.Count -lt 1) { return "Expected >= 1 closed, got $($r.Count)" }
    $allClosed = ($r | Where-Object { $_.status -ne 'closed' }).Count -eq 0
    return $allClosed
}

Test-Case "Filter list by assignee=agent-2" {
    $r = Invoke-RestMethod "$BASE/api/tickets?assigned=agent-2" -Headers (hdr 'agent')
    foreach ($t in $r) {
        if ($t.assigned_to -ne 'agent-2') { return "Wrong assignee: $($t.assigned_to)" }
    }
    return $true
}

Test-Case "Filter list by priority=high" {
    $r = Invoke-RestMethod "$BASE/api/tickets?priority=high" -Headers (hdr 'agent')
    foreach ($t in $r) {
        if ($t.priority -ne 'high') { return "Wrong priority: $($t.priority)" }
    }
    return $true
}

Test-Case "Filter list by unassigned" {
    $r = Invoke-RestMethod "$BASE/api/tickets?assigned=unassigned" -Headers (hdr 'agent')
    foreach ($t in $r) {
        if ($null -ne $t.assigned_to) { return "Should be unassigned" }
    }
    return $true
}

Test-Case "Supervisor can list users" {
    $users = Invoke-RestMethod "$BASE/api/users" -Headers (hdr 'super')
    return ($users.Count -ge 3)
}

Test-Case "Agent (not supervisor) cannot view stats overview (403)" {
    try {
        $r = Invoke-RestMethod "$BASE/api/stats/overview" -Headers (hdr 'agent')
        return "Should have failed"
    } catch {
        $sc = $_.Exception.Response.StatusCode.value__
        if ($sc -eq 403) { return $true }
        return "Expected 403, got $sc"
    }
}

Test-Case "Supervisor overview stats correct" {
    $ov = Invoke-RestMethod "$BASE/api/stats/overview" -Headers (hdr 'super')
    if ($ov.total -lt 2) { return "Total wrong: $($ov.total)" }
    if ($ov.duplicate_emails -lt 1) { return "No duplicate detected" }
    if ($ov.duplicate_tickets -lt 1) { return "No duplicate tickets" }
    return $true
}

Test-Case "Supervisor agent stats with filters" {
    $stats = Invoke-RestMethod "$BASE/api/stats/by-agent" -Headers (hdr 'super')
    if ($stats.agents.Count -lt 1) { return "No agent stats" }
    $agent2 = Invoke-RestMethod "$BASE/api/stats/by-agent?agent=agent-2" -Headers (hdr 'super')
    foreach ($a in $agent2.agents) {
        if ($a.agent_id -ne 'agent-2') { return "Agent filter failed" }
    }
    return $true
}

Test-Case "Supervisor duplicate tickets list" {
    $dup = Invoke-RestMethod "$BASE/api/stats/duplicates" -Headers (hdr 'super')
    return ($dup.Count -ge 2)
}

Write-Host "`n========== Round 1 Tests Complete ==========" -ForegroundColor Magenta
Write-Host ("PASS: " + $script:PASS + " / FAIL: " + $script:FAIL) -ForegroundColor $(if ($script:FAIL -eq 0) {'Green'} else {'Red'})

$script:totalBefore = $null
$script:dupBefore = $null
$ov = Invoke-RestMethod "$BASE/api/stats/overview" -Headers (hdr 'super')
$script:totalBefore = $ov.total
$script:dupBefore = $ov.duplicate_tickets
Write-Host ("`nBefore restart - Total tickets: " + $script:totalBefore + ", Duplicates: " + $script:dupBefore) -ForegroundColor Cyan
Write-Host "`nNEXT: Will restart backend and verify persistence"
