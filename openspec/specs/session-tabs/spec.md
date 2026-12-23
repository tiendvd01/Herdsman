# session-tabs Specification

## Purpose

Defines how the tabs of a workspace present their controls, so that assistive technology announces what each control really does to a session.

## Requirements

### Requirement: The close control of a session tab is named for closing
The close control of a session tab SHALL be named for closing the tab, because it ends the session's agent. It MUST NOT be announced as hiding the tab.

#### Scenario: Screen reader reads the control
- **WHEN** assistive technology reads the close control of the tab "Final task"
- **THEN** it announces "Close tab Final task"
