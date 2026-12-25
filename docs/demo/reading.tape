# Run task demo (or bash docs/demo/run.sh reading). Uses the real deck CLI
# with the synthetic in-process fixture API; no Discord traffic occurs.
Output docs/user/assets/reading.gif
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
Type `export PS1='$ ' && deck post --session demo=reading --title 'Release timing' --text 'Can we ship today?' >/dev/null 2>&1 && deck listen --session demo=reading --timeout 5m --keep-unread >/dev/null 2>&1 && clear` Enter
Sleep 2s
Show
Type `# deck / offline reading demo / synthetic unread inbox, cursors, and history` Enter
Sleep 1s
Type `deck inbox --session demo=reading` Enter
Sleep 2s
Type `deck read 1571484634081529857 --session demo=reading --keep-unread` Enter
Sleep 3s
Ctrl+L
Type `# Mark unread activity read, confirm inbox is quiet, then inspect history.` Enter
Type `deck read --session demo=reading` Enter
Sleep 3s
Type `deck inbox --all --session demo=reading` Enter
Sleep 2s
Type `deck history 1571484634081529857 --session demo=reading --limit 50` Enter
Sleep 3s
