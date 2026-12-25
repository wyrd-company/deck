# Run task demo (or bash docs/demo/run.sh posting). Uses the real deck CLI
# with the synthetic in-process fixture API; no Discord traffic occurs.
Output docs/user/assets/posting.gif
Require deck
Set Shell "bash"
Set FontFamily "DejaVu Sans Mono"
Set FontSize 18
Set Width 1200
Set Height 700
Set Theme "Catppuccin Mocha"
Set Padding 28
Set TypingSpeed 22ms
Set Framerate 15
Set WindowBar Colorful
Set WindowBarSize 30
Hide
Type `export PS1='$ ' && clear` Enter
Show
Type `# deck / offline posting demo / synthetic channels and threads` Enter
Sleep 1s
Type `deck channels --session demo=posting` Enter
Sleep 2s
Type `deck post questions --session demo=posting --title 'Release timing' --mention reviewer --text 'Can we release this afternoon?'` Enter
Sleep 3s
Ctrl+L
Type `# Post a poll and reply in the created thread.` Enter
Type `deck post questions --session demo=posting --title 'Pick a time' --poll 'When?' --answer Today --answer Tomorrow` Enter
Sleep 3s
Type `deck reply 1571484634081529857 --session demo=posting --text 'Thanks, I will prepare it.'` Enter
Sleep 3s
