### Fixed
- Choosing a Local mode preset (Coding or Chat) just after a model finished downloading no longer does nothing. Shellby was still checking which models had arrived, and turned the preset away with "Still looking". It now waits for that check, then looks again, so the preset picks up the model that just came in.
