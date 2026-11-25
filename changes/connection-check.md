### New

- When Claude can't be reached, the card now has **Check the connection**. It runs Claude Code's own check (`claude doctor`, Claude Code 2.1.331 or later) and says which host answered and which didn't, so a proxy that's blocking Claude shows up as that instead of "looks to be offline".
- A reply cut off partway, which a proxy or firewall often does to compressed replies, now offers **Ask for uncompressed replies**. It switches Claude Code to uncompressed replies and sends your message again. To switch back, choose Check the connection and then **Turn compressed replies back on**.
