# context-usage Specification

## Purpose

Defines what the message box shows about how full the conversation of a session is, against what it measures that, how it marks where Claude compacts by itself, and when it offers to compact.

## Requirements

### Requirement: The conversation is measured against what the model holds
The message box SHALL show the tokens of the conversation, the tokens that the model of the session holds, and the share of the first in the second as a bar and a percentage. A size that the user or the settings of Claude Code chose for compacting MUST NOT stand in for what the model holds. While the app does not know yet what the model holds, it SHALL show a dash in that place and no percentage of another number. It SHALL keep the number that it knew for a session when that session goes on.

#### Scenario: Smaller size chosen
- **WHEN** a provider compacts near 400,000 tokens, and a session of it on a model that holds 1,000,000 tokens has 356,000 in its conversation
- **THEN** the message box shows "356K / 1M" and 36%

#### Scenario: First turn of a new session
- **WHEN** the first turn of a new session of that provider works and Claude has used its first tool
- **THEN** the message box shows the tokens of the conversation against 1M, not against 400K

#### Scenario: Session goes on after a night
- **WHEN** a session that showed "356K / 1M" wakes and Claude answers
- **THEN** the message box goes on showing 1M, without a moment in which it shows 400K or a dash

#### Scenario: Codex session
- **WHEN** a Codex session reports 96,000 of 272,000 tokens
- **THEN** the message box shows "96K / 272K" and 35% as before, without a mark

### Requirement: The bar marks where Claude compacts by itself
When Claude compacts by itself before the model is full, the bar SHALL have a mark at that size. A tooltip SHALL name the tokens of the conversation, what the model holds, and the size at which Claude compacts by itself. A screen reader SHALL get the same from the status text. When Claude does not compact by itself, there SHALL be no mark and no such size.

#### Scenario: Mark and tooltip
- **WHEN** Claude compacts a session by itself at 367,000 of 1,000,000 tokens and the user rests the pointer on the bar
- **THEN** the bar has a mark at about 37%, and the tooltip says that Claude compacts by itself at about 367K tokens

#### Scenario: Compaction turned off in Claude Code
- **WHEN** the settings of Claude Code turn compacting by itself off
- **THEN** the bar has no mark, and the tooltip names no size for it

### Requirement: Color and Compact go by where Claude compacts
The bar SHALL change its color, and the message box SHALL offer Compact, by how near the conversation is to the size at which Claude compacts by itself: from 80% of that size as a warning and from 95% of it as the last stage. Without such a size, both SHALL go by what the model holds.

#### Scenario: Near the compaction, far from full
- **WHEN** a conversation holds 310,000 tokens, Claude compacts by itself at 367,000 and the model holds 1,000,000
- **THEN** the bar has the color of a warning at 31%, and the message box offers Compact

#### Scenario: Far from both
- **WHEN** the same session holds 120,000 tokens
- **THEN** the bar has its normal color, and the message box does not offer Compact
