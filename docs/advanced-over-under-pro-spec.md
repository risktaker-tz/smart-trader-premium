# Advanced Over & Under Pro Tool — Full Specification

See the user's original message for the complete end-to-end specification.
This file serves as the implementation reference document.

## Key Points Summary

- New tool: "Advanced Over & Under Pro" placed below Strategy Builder
- 4 supported market groups: Continuous Indices, 1-Second Indices, Daily Reset Indices, Jump Indices
- Strong Over: first 3 ranked digits must be 5-9, gaps <= configured tolerance
- Strong Under: first 3 ranked digits must be 0-4, gaps <= configured tolerance
- Default tolerance: 0.3pp (user editable)
- Default Over barrier: Over 2, Default Under barrier: Under 7
- Entry sequence: directional setup → touch qualified side → return → reappearance at 1st-ranked → execute
- Default 4 back-to-back trades, take-profit can stop early
- Auto Executor arms qualified candidates, manual mode allows user selection
- No markets outside the 4 groups, no deselected markets
- Preserve all existing Trading Lab tools
