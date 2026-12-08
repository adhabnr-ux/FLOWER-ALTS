# Petal installer for Windows.
#
#   irm https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.ps1 | iex
#
# What it does, all of it inside your own user profile, with no administrator rights:
#   1. Downloads Petal (one HTML file, about 300 KB) and its icon over HTTPS.
#   2. Checks each download against the SHA-256 written in this script, and stops if one differs.
#   3. Puts the file in %LOCALAPPDATA%\PetalFlow and adds a Start menu and Desktop shortcut that
#      open it in its own window, using Edge, Chrome or Brave - whichever is already installed.
#
# What it never does: ask for administrator rights, install a browser or any other program,
# start a background service, change execution policy or any system setting, collect anything,
# or touch another app. In particular it does not read, change or remove Flower or its data.
#
#   update      run the same command again (your rounds are kept)
#   uninstall   Settings > Apps > Petal > Uninstall, or:
#               $env:PETAL_ACTION='uninstall'; irm .../install.ps1 | iex     (your rounds are kept)
#   erase       $env:PETAL_ACTION='purge';     irm .../install.ps1 | iex     (rounds deleted too)
#   check       $env:PETAL_ACTION='check';     irm .../install.ps1 | iex
#
# Optional, set before running:  $env:PETAL_NO_DESKTOP=1  (no Desktop shortcut),
# $env:PETAL_OPEN=1  (open Petal when done),  $env:PETAL_BROWSER='C:\...\browser.exe'.
#
# It uses only ordinary cmdlets, so it also runs where PowerShell is locked down to
# "Constrained Language" mode, as on many school and office computers. This file is plain ASCII.

& {
	$ErrorActionPreference = 'Stop'
	$ProgressPreference = 'SilentlyContinue'

	$Repo = 'adhabnr-ux/FLOWER-ALTS'

	# ---- pinned by build/pin.mjs: the exact release this installer accepts (do not edit by hand) ----
	$PetalVersion = '1.0.2'
	$PetalRef = '1c5bac0281891712e50a1d7d2aa01997ec18d882'
	$ShaHtml = '9a5b64babed5562ef175fd3dabc1ed7c4a310eb98564a16a3c5a573f9ff4027f'
	$ShaIco = '67e747b4ae266d8d7a7a656cc6d4de74d6e9f29eef015b0fbfa9481aa7e091c3'
	# ---- end pinned ----

	$Action = 'install'
	if ($env:PETAL_ACTION) { $Action = $env:PETAL_ACTION }
	# The action applies to this run only, so a later plain install command installs again.
	$env:PETAL_ACTION = $null

	function Say($Text) { Write-Host $Text }
	function Note($Text) { Write-Host $Text -ForegroundColor DarkGray }

	if (($PSVersionTable.PSVersion.Major -ge 6) -and (-not $IsWindows)) {
		Say 'This is the Windows installer. On macOS or Linux use:'
		Say "  curl -fsSL https://raw.githubusercontent.com/$Repo/HEAD/install.sh | sh"
		return
	}
	if (-not $env:LOCALAPPDATA -or -not (Test-Path -LiteralPath $env:LOCALAPPDATA -PathType Container)) {
		throw 'Petal was not installed: LOCALAPPDATA is not set, so there is nowhere to install to.'
	}

	$Data = Join-Path $env:LOCALAPPDATA 'PetalFlow'
	$AppDir = Join-Path $Data 'app'
	$HtmlPath = Join-Path $AppDir 'petal.html'
	$IcoPath = Join-Path $AppDir 'petal.ico'
	$ListPath = Join-Path $Data 'shortcuts.txt'
	$BrowserNote = Join-Path $Data 'browser.txt'
	$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PetalFlow'
	$RawBase = "https://raw.githubusercontent.com/$Repo/HEAD"

	# Belt and braces: Petal's names are fixed and different from Flower's, but refuse outright
	# to write to or remove anything that belongs to Flower.
	function Assert-NotFlower($Path) {
		$flower = @(
			(Join-Path $env:LOCALAPPDATA 'Programs\Flower'),
			(Join-Path $env:LOCALAPPDATA 'FlowerDesktop')
		)
		if ($env:APPDATA) { $flower += (Join-Path $env:APPDATA 'Flower') }
		foreach ($f in $flower) {
			if (($Path -eq $f) -or ($Path -like ([WildcardPattern]::Escape($f) + '\*'))) {
				throw "Petal installer: internal error, refusing to touch Flower's files ($Path)."
			}
		}
		if ($Path -match '(?i)\\Flower\.(lnk|url)$') {
			throw "Petal installer: internal error, refusing to touch Flower's shortcut ($Path)."
		}
	}

	# SHA-256 of a file as 64 lower-case hex characters, or '' if this computer will not compute
	# one. Get-FileHash is missing or unusable in some sessions (a Windows PowerShell started from
	# PowerShell 7, some locked-down setups), so Windows' own certutil is the second way.
	function Get-Sha256($Path) {
		try {
			$hash = "$((Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash)".ToLower()
			if ($hash -cmatch '^[0-9a-f]{64}$') { return $hash }
		} catch { }
		try {
			$root = $env:SystemRoot
			if (-not $root) { $root = $env:windir }
			if ($root) {
				$certutil = Join-Path $root 'System32\certutil.exe'
				if (Test-Path -LiteralPath $certutil -PathType Leaf) {
					foreach ($line in @(& $certutil -hashfile $Path SHA256)) {
						# the hash is on a line of its own; very old Windows spaces the bytes out
						$hex = ("$line" -replace '\s', '').ToLower()
						if ($hex -cmatch '^[0-9a-f]{64}$') { return $hex }
					}
				}
			}
		} catch { }
		return ''
	}

	function Get-Verified($Name, $Sha, $Dest) {
		if (-not $Sha) {
			throw "Petal was not installed: this copy of the installer carries no checksum for $Name. Use the command from the README."
		}
		$explicit = $false
		if ($env:PETAL_BASE_URL) {
			# An explicit source (used by the tests, or for a mirror). The checksum still has to match.
			$explicit = $true
			$sources = @($env:PETAL_BASE_URL.TrimEnd('/').TrimEnd('\') + '/' + $Name)
		} else {
			$sources = @(
				"https://raw.githubusercontent.com/${Repo}/${PetalRef}/dist/${Name}",
				"https://cdn.jsdelivr.net/gh/${Repo}@${PetalRef}/dist/${Name}"
			)
		}
		# A download that could not be made at all is often a passing fault (a busy network, a name
		# that could not be looked up just then), so it is tried again, twice, after a short wait.
		# A file that arrived but was not the right one is not asked for again.
		$said = ''
		for ($round = 1; $round -le 3; $round++) {
			$again = $false
			foreach ($source in $sources) {
				if (Test-Path -LiteralPath $Dest) { Remove-Item -LiteralPath $Dest -Force }
				try {
					if ($source -like 'https://*') {
						try {
							Invoke-WebRequest -Uri $source -OutFile $Dest -UseBasicParsing -TimeoutSec 180
						} catch {
							$again = $true
							$said = "$($_.Exception.Message)"
							continue
						}
					} elseif ($explicit -and (Test-Path -LiteralPath $source -PathType Leaf)) {
						Copy-Item -LiteralPath $source -Destination $Dest
					} else {
						continue # plain http and anything else is refused
					}
				} catch {
					continue
				}
				if (Test-Path -LiteralPath $Dest) {
					$got = Get-Sha256 $Dest
					if ($got -eq $Sha) { return }
					Remove-Item -LiteralPath $Dest -Force
					if (-not $got) {
						# Never install what could not be checked.
						throw "Petal was not installed: this computer would not compute a SHA-256 checksum, so the download could not be verified. Nothing on this computer was changed. The web edition in the README needs no install."
					}
				}
				if ($round -eq 1) { Write-Warning "A download did not match its checksum and was thrown away: $source" }
			}
			if (-not $again -or $round -ge 3) { break }
			if ($round -eq 1) { Say '  the download did not get through; trying again...' }
			Start-Sleep -Seconds (2 * $round)
		}
		$why = ''
		if ($said) {
			if ($said.Length -gt 200) { $said = $said.Substring(0, 200) }
			$why = " (The last attempt reported: $said)"
		}
		throw "Petal was not installed: could not download a correct copy of $Name. Check the connection (a school or office network may block GitHub) and try again, or use the web edition from the README. Nothing on this computer was changed.$why"
	}

	# The browser that will show Petal's window. The one used last time is kept, so your rounds
	# stay where they are; otherwise your default browser if it is one of these, then Edge, etc.
	function Find-Browser {
		if ($env:PETAL_BROWSER) {
			if (-not (Test-Path -LiteralPath $env:PETAL_BROWSER -PathType Leaf)) { throw "PETAL_BROWSER is set to '$($env:PETAL_BROWSER)', which is not a file." }
			return @{ Key = 'custom'; Path = $env:PETAL_BROWSER }
		}
		if (Test-Path -LiteralPath $BrowserNote) {
			$line = @(Get-Content -LiteralPath $BrowserNote -TotalCount 1 -Encoding UTF8)
			if ($line.Count -gt 0) {
				$parts = "$($line[0])" -split '\|', 2
				if (($parts.Count -eq 2) -and $parts[1] -and (Test-Path -LiteralPath $parts[1] -PathType Leaf)) {
					return @{ Key = $parts[0]; Path = $parts[1] }
				}
			}
		}
		$known = @(
			@{ Key = 'edge'; Rel = 'Microsoft\Edge\Application\msedge.exe'; ProgId = 'MSEdge' },
			@{ Key = 'chrome'; Rel = 'Google\Chrome\Application\chrome.exe'; ProgId = 'Chrome' },
			@{ Key = 'brave'; Rel = 'BraveSoftware\Brave-Browser\Application\brave.exe'; ProgId = 'Brave' },
			@{ Key = 'vivaldi'; Rel = 'Vivaldi\Application\vivaldi.exe'; ProgId = 'Vivaldi' }
		)
		$default = ''
		try {
			$default = "$((Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice' -ErrorAction Stop).ProgId)"
		} catch { $default = '' }
		$ordered = @()
		foreach ($b in $known) { if ($default -like ($b.ProgId + '*')) { $ordered += $b } }
		foreach ($b in $known) { if ($default -notlike ($b.ProgId + '*')) { $ordered += $b } }
		$roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)
		foreach ($b in $ordered) {
			foreach ($root in $roots) {
				if (-not $root) { continue }
				$candidate = Join-Path $root $b.Rel
				if (Test-Path -LiteralPath $candidate -PathType Leaf) { return @{ Key = $b.Key; Path = $candidate } }
			}
		}
		return $null
	}

	function Get-DesktopFolder {
		$desktop = ''
		try { $desktop = [Environment]::GetFolderPath('Desktop') } catch { $desktop = '' }
		if (-not $desktop) {
			try {
				$desktop = "$((Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -ErrorAction Stop).Desktop)"
			} catch { $desktop = '' }
		}
		if (-not $desktop -and $env:USERPROFILE) { $desktop = Join-Path $env:USERPROFILE 'Desktop' }
		if ($desktop -and (Test-Path -LiteralPath $desktop -PathType Container)) { return $desktop }
		return ''
	}

	# A path as a single-quoted PowerShell literal.
	function Get-Quoted($Text) {
		return "'" + ($Text -replace "'", "''") + "'"
	}

	# The file:// address of a path: each folder name percent-encoded, so spaces, #, % and
	# letters outside English all survive.
	function Get-FileUrl($Path) {
		$parts = @()
		foreach ($part in ($Path -split '\\')) {
			if ($part -match '^[A-Za-z]:$') { $parts += $part } else { $parts += [uri]::EscapeDataString($part) }
		}
		if ($Path -like '\\*') { return 'file://' + (($parts | Where-Object { $_ }) -join '/') } # \\server\share
		return 'file:///' + ($parts -join '/')
	}

	# A real shortcut (.lnk) straight to the browser, so nothing has to run a script to open Petal.
	# Where PowerShell is locked down and cannot create one, a plain .url shortcut is used instead.
	function New-PetalShortcut($Folder, $Name, $Browser, $Arguments) {
		$lnk = Join-Path $Folder ($Name + '.lnk')
		$url = Join-Path $Folder ($Name + '.url')
		Assert-NotFlower $lnk
		Assert-NotFlower $url
		if ($Browser) {
			try {
				$shell = New-Object -ComObject WScript.Shell
				$link = $shell.CreateShortcut($lnk)
				$link.TargetPath = $Browser.Path
				$link.Arguments = $Arguments
				$link.WorkingDirectory = $AppDir
				$link.IconLocation = "$IcoPath,0"
				$link.Description = 'Petal - debate flowing'
				$link.Save()
				if (Test-Path -LiteralPath $url) { Remove-Item -LiteralPath $url -Force }
				return $lnk
			} catch {
				# fall through to the .url shortcut
			}
		}
		# The address is percent-encoded, so it is always ASCII. The icon line is left out when its
		# path is not (a .url file is read in the system's old code page, which may not hold it).
		$text = "[InternetShortcut]`r`nURL=$(Get-FileUrl $HtmlPath)`r`n"
		if ($IcoPath -cmatch '^[\x20-\x7E]+$') { $text += "IconFile=$IcoPath`r`nIconIndex=0`r`n" }
		if (Test-Path -LiteralPath $lnk) { Remove-Item -LiteralPath $lnk -Force }
		Set-Content -LiteralPath $url -Value $text -Encoding ASCII -NoNewline
		return $url
	}

	function Get-OwnShortcuts {
		if (Test-Path -LiteralPath $ListPath) { return @(Get-Content -LiteralPath $ListPath -Encoding UTF8 | Where-Object { $_ }) }
		return @()
	}

	# Pick a shortcut name that does not replace a shortcut somebody else made.
	function Get-FreeName($Folder, $Own) {
		foreach ($name in @('Petal', 'Petal Flow', 'Petal (debate flows)')) {
			$taken = $false
			foreach ($ext in @('.lnk', '.url')) {
				$p = Join-Path $Folder ($name + $ext)
				if ((Test-Path -LiteralPath $p) -and ($Own -notcontains $p)) { $taken = $true }
			}
			if (-not $taken) { return $name }
		}
		return ''
	}

	function Test-PetalSelf($Browser) {
		if (-not $Browser) { return 'skipped (no Edge, Chrome or Brave to run it in)' }
		$tmp = Join-Path $env:TEMP ('petal-selftest-' + (Get-Random))
		$result = 'skipped (the browser would not run without a window here)'
		try {
			New-Item -ItemType Directory -Path $tmp -Force | Out-Null
			$out = Join-Path $tmp 'dom.txt'
			$err = Join-Path $tmp 'err.txt'
			$arguments = "--headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir=`"$tmp\profile`" --dump-dom `"$(Get-FileUrl $HtmlPath)#selftest`""
			$proc = Start-Process -FilePath $Browser.Path -ArgumentList $arguments -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -WindowStyle Hidden
			Wait-Process -Id $proc.Id -Timeout 45 -ErrorAction SilentlyContinue
			if (Get-Process -Id $proc.Id -ErrorAction SilentlyContinue) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
			if (Test-Path -LiteralPath $out) {
				if (Select-String -LiteralPath $out -Pattern 'data-selftest="pass"' -SimpleMatch -Quiet) { $result = 'passed' }
				elseif (Select-String -LiteralPath $out -Pattern 'data-selftest="fail"' -SimpleMatch -Quiet) { $result = 'FAILED' }
			}
		} catch {
			$result = 'skipped (could not start the browser for the check)'
		}
		try { Start-Sleep -Milliseconds 300; Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } catch { }
		return $result
	}

	function Remove-PetalApp($Purge) {
		$removed = $false
		foreach ($shortcut in (Get-OwnShortcuts)) {
			Assert-NotFlower $shortcut
			if (Test-Path -LiteralPath $shortcut) {
				Remove-Item -LiteralPath $shortcut -Force
				Say "removed $shortcut"
				$removed = $true
			}
		}
		Assert-NotFlower $Data
		if (Test-Path -LiteralPath $AppDir) {
			Remove-Item -LiteralPath $AppDir -Recurse -Force
			Say "removed $AppDir"
			$removed = $true
		}
		foreach ($file in @($ListPath, $BrowserNote)) {
			if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
		}
		if (Test-Path -LiteralPath $UninstallKey) { Remove-Item -LiteralPath $UninstallKey -Recurse -Force }
		if ($Purge) {
			if (Test-Path -LiteralPath $Data) {
				Remove-Item -LiteralPath $Data -Recurse -Force
				Say "removed $Data (including your rounds)"
				$removed = $true
			}
		} elseif (Test-Path -LiteralPath $Data) {
			if (@(Get-ChildItem -LiteralPath $Data -Force).Count -eq 0) {
				Remove-Item -LiteralPath $Data -Force
			} else {
				Say ''
				Say "Your rounds were kept in: $Data"
				Say "Installing Petal again brings them back. To delete them too, use `$env:PETAL_ACTION='purge'."
			}
		}
		if (-not $removed) { Say 'Petal is not installed for this user; nothing to remove.' }
		Say "Done. Nothing outside Petal's own folders and shortcuts was touched."
	}

	function Install-PetalApp {
		Say "Installing Petal $PetalVersion (for this user only; no administrator rights needed)"
		try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

		Assert-NotFlower $Data
		$isNew = -not (Test-Path -LiteralPath $Data)
		New-Item -ItemType Directory -Path $Data -Force | Out-Null
		$stage = Join-Path $Data ('.incoming-' + (Get-Random))
		New-Item -ItemType Directory -Path $stage -Force | Out-Null
		try {
			Note '  downloading and checking (SHA-256)...'
			Get-Verified 'petal.html' $ShaHtml (Join-Path $stage 'petal.html')
			Get-Verified 'petal.ico' $ShaIco (Join-Path $stage 'petal.ico')

			# Everything is downloaded and verified; only now is anything put in place.
			New-Item -ItemType Directory -Path $AppDir -Force | Out-Null
			Move-Item -LiteralPath (Join-Path $stage 'petal.html') -Destination $HtmlPath -Force
			Move-Item -LiteralPath (Join-Path $stage 'petal.ico') -Destination $IcoPath -Force
			Set-Content -LiteralPath (Join-Path $AppDir 'VERSION') -Value $PetalVersion -Encoding ASCII
		} finally {
			# Leave no trace if it failed: the temporary folder goes, and so does Petal's folder if
			# this run created it and it is still empty.
			if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
			if ($isNew -and (Test-Path -LiteralPath $Data) -and (@(Get-ChildItem -LiteralPath $Data -Force).Count -eq 0)) {
				Remove-Item -LiteralPath $Data -Force -ErrorAction SilentlyContinue
			}
		}

		$browser = Find-Browser
		$arguments = ''
		if ($browser) {
			$profileDir = Join-Path $Data ('profiles\' + $browser.Key)
			New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
			$arguments = "--app=`"$(Get-FileUrl $HtmlPath)`" --user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check"
			if ($browser.Key -ne 'custom') { Set-Content -LiteralPath $BrowserNote -Value ($browser.Key + '|' + $browser.Path) -Encoding UTF8 }
		}

		$own = Get-OwnShortcuts
		$made = @()
		$folders = @()
		if ($env:APPDATA) {
			$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
			if (Test-Path -LiteralPath $startMenu -PathType Container) { $folders += $startMenu }
		}
		if (-not $env:PETAL_NO_DESKTOP) {
			$desktop = Get-DesktopFolder
			if ($desktop) { $folders += $desktop }
		}
		foreach ($folder in $folders) {
			$name = Get-FreeName $folder $own
			if (-not $name) { continue }
			try { $made += (New-PetalShortcut $folder $name $browser $arguments) } catch { Write-Warning "Could not create a shortcut in $folder" }
		}
		# Shortcuts from an earlier install that were not made again (a renamed one, say) are removed.
		foreach ($old in $own) {
			if (($made -notcontains $old) -and (Test-Path -LiteralPath $old)) { Assert-NotFlower $old; Remove-Item -LiteralPath $old -Force }
		}
		Set-Content -LiteralPath $ListPath -Value $made -Encoding UTF8

		# Show Petal under Settings > Apps, with an Uninstall button that needs no download.
		try {
			$steps = @()
			foreach ($m in $made) { $steps += "Remove-Item -LiteralPath $(Get-Quoted $m) -Force -ErrorAction SilentlyContinue" }
			$steps += "Remove-Item -LiteralPath $(Get-Quoted $AppDir) -Recurse -Force -ErrorAction SilentlyContinue"
			$steps += "Remove-Item -LiteralPath $(Get-Quoted $ListPath),$(Get-Quoted $BrowserNote) -Force -ErrorAction SilentlyContinue"
			$steps += "Remove-Item -LiteralPath $(Get-Quoted $UninstallKey) -Recurse -Force -ErrorAction SilentlyContinue"
			$uninstall = 'powershell.exe -NoProfile -WindowStyle Hidden -Command "' + ($steps -join '; ') + '"'
			New-Item -Path $UninstallKey -Force | Out-Null
			Set-ItemProperty -Path $UninstallKey -Name 'DisplayName' -Value 'Petal'
			Set-ItemProperty -Path $UninstallKey -Name 'DisplayVersion' -Value $PetalVersion
			Set-ItemProperty -Path $UninstallKey -Name 'Publisher' -Value 'Petal (open source)'
			Set-ItemProperty -Path $UninstallKey -Name 'DisplayIcon' -Value $IcoPath
			Set-ItemProperty -Path $UninstallKey -Name 'InstallLocation' -Value $Data
			Set-ItemProperty -Path $UninstallKey -Name 'URLInfoAbout' -Value "https://github.com/$Repo"
			Set-ItemProperty -Path $UninstallKey -Name 'UninstallString' -Value $uninstall
			Set-ItemProperty -Path $UninstallKey -Name 'NoModify' -Value 1 -Type DWord
			Set-ItemProperty -Path $UninstallKey -Name 'NoRepair' -Value 1 -Type DWord
			Set-ItemProperty -Path $UninstallKey -Name 'EstimatedSize' -Value 512 -Type DWord
		} catch {
			Note '  (could not add Petal to the Settings > Apps list; the uninstall command still works)'
		}

		Note "  running Petal's built-in checks..."
		$check = Test-PetalSelf $browser
		if ($check -eq 'FAILED') {
			Write-Warning "Petal's built-in checks FAILED in this browser. Petal is installed, but please report this: https://github.com/$Repo/issues"
		} else {
			Note "  built-in checks: $check"
		}

		Say ''
		Say 'Petal is installed.'
		$ownWindow = $false
		foreach ($m in $made) { if ($m -like '*.lnk') { $ownWindow = $true } }
		if ($made.Count -gt 0) { Say '  Open it:    Start menu or Desktop, "Petal"' } else { Say "  Open it:    $HtmlPath" }
		if ($ownWindow) {
			Say "  Browser:    $($browser.Path)"
			Say "  Your rounds stay on this computer, in:  $Data"
		} else {
			Say '  Browser:    your default browser (as a tab)'
			if ($browser) { Note '              PowerShell is locked down on this computer, so Petal could not be given its own window.' }
			Say '  Your rounds stay on this computer, inside that browser. Clearing its browsing data would'
			Say '  delete them, so now and then use More > "Back up everything" on Petal''s first page.'
		}
		Say '  Update:     run the same install command again'
		Say '  Uninstall:  Settings > Apps > Petal, or'
		Say "              `$env:PETAL_ACTION='uninstall'; irm $RawBase/install.ps1 | iex"
		if ($env:PETAL_OPEN) {
			if ($ownWindow) { Start-Process -FilePath $browser.Path -ArgumentList $arguments } else { Start-Process -FilePath $HtmlPath }
		}
	}

	if ($Action -eq 'install') {
		Install-PetalApp
	} elseif ($Action -eq 'uninstall') {
		Remove-PetalApp $false
	} elseif ($Action -eq 'purge') {
		Remove-PetalApp $true
	} elseif ($Action -eq 'check') {
		if (-not (Test-Path -LiteralPath $HtmlPath)) { throw 'Petal is not installed for this user.' }
		if (-not $ShaHtml) { throw 'This copy of the installer carries no checksums.' }
		$got = Get-Sha256 $HtmlPath
		if (-not $got) { throw 'This computer would not compute a SHA-256 checksum, so the installed copy could not be checked.' }
		if ($got -eq $ShaHtml) {
			Say "OK: the installed Petal is exactly release $PetalVersion."
			Say "    sha256 $got"
		} else {
			Say "The installed Petal is not release $PetalVersion."
			Say "    installed  sha256 $got"
			Say "    release    sha256 $ShaHtml"
			throw 'The installed copy differs from this release. If you did not expect that, run the install command again.'
		}
	} else {
		throw "Petal installer: unknown PETAL_ACTION '$Action' (use install, uninstall, purge or check)."
	}
}
