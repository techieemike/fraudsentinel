FRAUDSENTINEL: GATE 1 EXECUTION PROCEDURE WITH SAFEGUARDS (FINAL CORRECTIONS)
=============================================================================

Authorized working directory: C:\Users\user\Documents\TheBigFish Lab\Needed\Projects\apps2\fraudsentinel

GATE 1 REMAINS CLOSED UNTIL EXPLICIT APPROVAL. DO NOT EXECUTE ANY COMMANDS
UNTIL YOU EXPLICITLY APPROVE THIS PROCEDURE.

---
CORRECTION 1: Branch-Creation Sequence
---------------------------------------
The feature/tenancy-layer branch does NOT currently exist. The sequence is:

Step 1: Verify current branch is `main`, HEAD matches `b0c9e4440e59688148170c1f7498f3a833b5addc`,
         and the Git index is empty. (Precondition checks Steps P1–P3)

Step 2: Complete all pre-staging manifest and exclusion checks (Steps S1–S4 plus new
        V1–V5 corrected validations).

Step 3: Create and switch to `feature/tenancy-layer` using `git switch -c
        feature/tenancy-layer`. This is the branch-creation step.

Step 4: Verify the new branch points to the original HEAD.
         `git rev-parse HEAD` must still equal `b0c9e4440e59688148170c1f7498f3a833b5addc`.

Step 5: Stage the approved 492 paths (Steps G1–G7 below).

Step 6: Complete post-staging verification and stop (Step G8 below).

The prohibition on `git switch` applies after staging, not to the initial branch
creation. `git switch -c feature/tenancy-layer` is the first operational step.

---
CORRECTION 2: V4 Modified-File Count Filter
---------------------------------------------
Step V4: Verify pre-staging Git status modified-file count (CORRECTED)
  # 37 modified tracked files ONLY (excludes deletions)
  $actualMods = @(git diff --diff-filter=M --name-only HEAD | Where-Object { $_ -ne '' })
  if ($actualMods.Count -ne 37) { throw "expected 37 modified tracked files, got $($actualMods.Count): stop" }
  
  # 354 deleted tracked files
  $actualDeletes = @(git diff --diff-filter=D --name-only HEAD | Where-Object { $_ -ne '' })
  if ($actualDeletes.Count -ne 354) { throw "expected 354 deleted tracked files, got $($actualDeletes.Count): stop" }
  
  # 110 untracked files in total (109 project files + 1 procedure metadata file)
  $allUntracked = @(git ls-files --others --exclude-standard | Where-Object { $_ -notlike '.phase0/*' })
  if ($allUntracked.Count -ne 110) { throw "expected 110 untracked files, got $($allUntracked.Count): stop" }
  
  # 109 project-related untracked files (101 approved additions + 8 excluded files)
  # Explicitly exclude the procedure metadata file from the project count
  $projectUntracked = @($allUntracked | Where-Object { $_ -ne 'Gate1-Procedure-With-Safeguards.md' })
  if ($projectUntracked.Count -ne 109) { throw "expected 109 project-related untracked files, got $($projectUntracked.Count): stop" }
  
  # Zero unexpected untracked files beyond the expected set
  $expectedProjectSet = @(
    Get-Content .phase0/staging-add.txt
    Get-Content .phase0/staging-excluded.txt
  ) | Sort-Object
  $surplus = @($projectUntracked | Where-Object { $_ -notin $expectedProjectSet })
  if ($surplus.Count -ne 0) { throw "unexpected untracked files in project set: $($surplus.Count) surplus: stop" }

---
CORRECTION 3: V5 Exact-Set Comparison Using Compare-Object
-----------------------------------------------------------
Step V5: Verify untracked path set matches complete expected set (CORRECTED)
  # The complete expected set includes 101 additions + 8 exclusions + 1 procedure file
  $expectedPaths = @(
    Get-Content .phase0/staging-add.txt
    Get-Content .phase0/staging-excluded.txt
    'Gate1-Procedure-With-Safeguards.md'
  ) | Sort-Object
  
  $actualPaths = @(git ls-files --others --exclude-standard | Where-Object { 
    $_ -notlike '.phase0/*'
  }) | Sort-Object
  
  $expectedPaths = @(
    Get-Content .phase0/staging-add.txt
    Get-Content .phase0/staging-excluded.txt
    'Gate1-Procedure-With-Safeguards.md'
) | Sort-Object

$actualPaths = @(
    git ls-files --others --exclude-standard |
    Where-Object { $_ -notlike '.phase0/*' }
) | Sort-Object

$comparison = @(
    Compare-Object `
        -ReferenceObject $expectedPaths `
        -DifferenceObject $actualPaths
)

if ($comparison.Count -gt 0) {
    $comparison | Format-Table
    throw "Untracked paths do not match the expected set. Stop."
}

"Verified: all 110 untracked paths match exactly."

---
Precondition Checks (run first, before branch creation)
------------------------------------------------------
Step P1: Confirm current branch is `main`
  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if ($branch -ne 'main') { throw "on '$branch', expected main: stop" }

Step P2: Confirm HEAD matches the A snapshot
  $head = (git rev-parse HEAD)
  if ($head -ne 'b0c9e4440e59688148170c1f7498f3a833b5addc') {
    throw "HEAD is $head, expected b0c9e4440e59688148170c1f7498f3a833b5addc: stop"
  }

Step P3: Confirm staging index is initially empty
  $cached = @(git diff --cached --name-only)
  if ($cached.Count -ne 0) { throw "index already has $($cached.Count) staged changes: stop" }

Step P4: Validate manifests against working-tree (Steps V1–V5)
  # All five must pass before proceeding

---
Branch-Creation and Staging Sequence
-------------------------------------
Step B1: Create and switch to the feature branch
  git switch -c feature/tenancy-layer
  if ($LASTEXITCODE -ne 0) { throw "git switch -c feature/tenancy-layer failed: stop" }

Step B2: Verify the new branch points to original HEAD
  $branchHead = (git rev-parse HEAD)
  if ($branchHead -ne 'b0c9e4440e59688148170c1f7498f3a833b5addc') {
    throw "on feature/tenancy-layer, HEAD is $branchHead, expected b0c9e4440e59688148170c1f7498f3a833b5addc: stop"
  }

Step B3: Dry-run validation (writes NOTHING, path-set sanity only)
  $dryRun1 = git add --dry-run --update
  $dryRun2 = git add --dry-run --literal-pathspecs --pathspec-from-file=.phase0/staging-add.txt
  if ($LASTEXITCODE -ne 0) { throw 'dry-run failed: stop' }

Step B4: Stage tracked modifications and deletions only (37 M + 354 D = 391)
  git add --update
  if ($LASTEXITCODE -ne 0) { throw 'git add --update failed: stop' }

Step B5: Stage the 101 manifest additions using literal pathspecs
  git add --literal-pathspecs --pathspec-from-file=.phase0/staging-add.txt
  if ($LASTEXITCODE -ne 0) { throw 'manifest additions staging failed: stop' }

Step B6: Post-stage verification of exact composition
  $staged = @(git diff --cached --name-status)
  $sAdd = @($staged | Where-Object { $_ -match "^A`t" }).Count
  $sMod = @($staged | Where-Object { $_ -match "^M`t" }).Count
  $sDel = @($staged | Where-Object { $_ -match "^D`t" }).Count
  
  "staged_add=$sAdd staged_mod=$sMod staged_del=$sDel total=$($staged.Count)"
  
  if ($staged.Count -ne 492) { throw "staged total=$($staged.Count), expected 492: stop" }
  if ($sAdd -ne 101) { throw "staged_add=$sAdd, expected 101: stop" }
  if ($sMod -ne 37) { throw "staged_mod=$sMod, expected 37: stop" }
  if ($sDel -ne 354) { throw "staged_del=$sDel, expected 354: stop" }

Step B7: Verify all 8 exclusions are absent from staged output
  $exc = Get-Content .phase0/staging-excluded.txt
  foreach ($p in $exc) {
    if ($staged -match [regex]::escape($p)) { throw "excluded path $p is staged: stop" }
  }

Step B8: Verify 8 untracked remnants remain outside .phase0/
  $remaining = @(git ls-files --others --exclude-standard | Where-Object { $_ -notlike '.phase0/*' })
  if ($remaining.Count -ne 8) { throw "expected 8 untracked remnants, got $($remaining.Count): stop" }
  $remainingSorted = $remaining | Sort-Object
  $excSorted = $exc | Sort-Object
  if ($remainingSorted -ne $excSorted) { throw "untracked remnants don't match excluded paths: stop" }

Step B9: Verify no secrets/env/generated files are staged
  $bad = @(git diff --cached --name-only | Select-String -Pattern '
    (^|/)\.env($|\.local$)
    |\.pem$
    |\.key$
    |node_modules/
    |\.next/
    |dist/
    |coverage/
    |\.venv/
    |__pycache__/
    |\.tsbuildinfo$
    |(^|/)\.phase0/
  ' -InputObject ($_ -replace "`t",""))
  if ($bad) { throw "forbidden path staged: $bad" }

Step B10: Final review snapshots
  git status --short
  git diff --cached --stat
  git diff --cached --name-status
  # Review output; expect: 492 staged (101A + 37M + 354D), 8 untracked excluded

---
STOP POINT (NO COMMIT, NO PUSH)
--------------------------------
After Step B10, stop completely. Do NOT execute:
  - git commit, git push, git switch (after this point), git reset, git clean
  - Any database migration, any file restore or revert

The staged snapshot (492 paths: 101A + 37M + 354D) on branch feature/tenancy-layer
is the Gate 1 deliverable. Review it. Wait for explicit approval to commit, or
for further instructions.

---
SAFETY CHECKLIST (verify before staging and branch creation)
----------------------------------------------------------
☐ P1: on `main` branch
☐ P2: HEAD = `b0c9e4440e59688148170c1f7498f3a833b5addc`
☐ P3: index empty (0 staged)
☐ V1: all 101 add paths exist on disk and are untracked
☐ V2: all 37 mod paths are tracked and have diff vs HEAD
☐ V3: all 354 del paths are tracked and have deletion vs HEAD
☐ V4: pre-staging status: 37 mods (filtered by --diff-filter=M), 354 dels, 110 untracked (109 project + 1 procedure meta)
☐ V5: 110 untracked paths exactly match expected set using Compare-Object (101 add + 8 exc + 1 procedure meta)
☐ S1: manifest line counts (add=101, mod=37, del=354, exc=8)
☐ S2: zero duplicates within each manifest
☐ S3: zero overlaps between manifests (add∩mod=0, add∩del=0, mod∩del=0)
☐ S4: 8 exclusions not in any staging manifest
☐ B1: `git switch -c feature/tenancy-layer` succeeds
☐ B2: new branch HEAD = `b0c9e4440e59688148170c1f7498f3a833b5addc`

---
If ANY assertion fails at any step: STOP immediately and report the exact
discrepancy. Do not attempt automatic repair. Report the failure condition
and the exact step at which it occurred.

Gate 1 is CLOSED. Do not execute any commands until you explicitly approve
this entire procedure.