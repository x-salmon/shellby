### Fixed
- **New chats on a computer you reach through a jump host no longer hang.** If the jump host wanted a password, Shellby's background checks waited for it at a prompt nobody could see, and the chat sat on "working" for ever. They now fail at once, a computer that takes too long is let go along with everything it started, and the ssh processes it left running are gone.
