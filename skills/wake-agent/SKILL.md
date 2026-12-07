---
name: wake-agent
description: Wait for a fixed duration with a bundled script, then send a tmux pane the command to continue its stalled agent task (for example, after a model usage limit resets). Use when an agent in a tmux pane has stalled and you want to wait, then nudge it to continue.
---

# Wake agent

Use this skill when a Pi agent or other interactive agent in a tmux pane has stalled — most commonly on a "usage limit has been reached" error — and you want to wait for the condition to clear, then send the pane the command to continue its task.

## Rule

Do not send keys into a busy agent. Capture the pane first. Only send the command when the agent is idle at the prompt. If it is mid-turn, report the state and do nothing.

## Steps

1. Identify the target pane. Use `tmux display-message -p -t <target> '#{session_name} #{window_index}.#{pane_index} #{pane_current_command} #{pane_current_path}'` and `tmux capture-pane -t <target> -p -S -20` to confirm it is a Pi session that is idle at the composer, not running a turn.

2. Choose the wait duration. Match the reset window of the condition; 52m was enough for one Codex usage limit, 4h30m for another. Do not guess below the known reset window.

3. Run the bundled wait script with the duration:

   ```sh
   bash scripts/wait.sh <duration>
   ```

   where `<duration>` is a number+unit string such as `52m`, `4h30m`, `90s`, or `1d`. Run it in the foreground with a matching tool timeout (longer than the duration). If the harness cannot hold a call that long, fall back to a background wait plus periodic polls and check before acting.

4. After the script prints its `WAKE:` marker, re-capture the pane.

5. If the pane is idle at the composer, send the continue command and the Enter press:

   ```sh
   tmux send-keys -t <target> -l "Continue your task."
   tmux send-keys -t <target> Enter
   ```

   Use `-l` so the text is sent literally, and send the Enter press as a separate key call. Pi has no `/continue` slash command; a plain-text prompt at the composer submits the phrase as a new prompt, which is what continues the agent. Capture the pane a few seconds later to confirm the turn started (for example, a "Working" spinner).

6. If the pane is busy (mid-turn, streaming, or tool calls running), do not send anything. Report the state and let the agent finish or report its own retry decision.

## Do not

- Do not send the command to a pane you have not verified as idle.
- Do not edit files in the target project while waiting.
- Do not babysit the pane after the send. Report what you sent and the confirmation seen, and stop.
- Do not guess the target pane from memory; resolve it with tmux.

## Caveats

The wait must block for the full duration, and the wake confirmation depends on the pane state at wake time. A condition such as a usage limit may recover after one duration and fail again immediately, so report any immediate re-error instead of sending a second command in a loop.
