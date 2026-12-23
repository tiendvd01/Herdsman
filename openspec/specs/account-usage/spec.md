# account-usage Specification

## Purpose

Defines how the status bar summarizes the account usage limits of each engine, so that the user sees a limit before it runs out.

## Requirements

### Requirement: The summary shows the window closest to its limit
For each engine, the status bar SHALL show the usage window with the highest percentage used, labelled with the window's length. When no window has a percentage, it SHALL show a dash with the weekly label.

#### Scenario: Five-hour window is higher
- **WHEN** Claude has used 83% of its 5-hour window and 12% of its weekly window
- **THEN** the status bar shows "83% 5h" for Claude

#### Scenario: Weekly window is higher
- **WHEN** Codex has used 20% of its 5-hour window and 64% of its weekly window
- **THEN** the status bar shows "64% 7d" for Codex

#### Scenario: No data
- **WHEN** an engine reports no usage data
- **THEN** the status bar shows "— 7d" for it
