# Run task demo (or bash docs/demo/run.sh help). Captures a crisp PNG
# screenshot of `deck --help` for docs/user/command-line.md.
Output "/demo/command-line-help.gif"
Require deck
Set Shell "bash"
Set FontFamily "DejaVu Sans Mono"
Set FontSize 18
Set Width 1200
Set Height 640
Set Theme "Catppuccin Mocha"
Set Padding 28
Set TypingSpeed 1ms
Set WindowBar Colorful
Set WindowBarSize 30
Hide
Type `export PS1='$ ' && clear` Enter
Sleep 500ms
Show
Type `deck --help` Enter
Sleep 1s
Screenshot docs/user/assets/command-line-help.png
Sleep 500ms
