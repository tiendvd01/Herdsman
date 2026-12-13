export function forwardNeovimText(event: KeyboardEvent, send: (text: string) => void): boolean {
  // OpenKey can put an entire replacement in the key. xterm's keypress path sends only its first character.
  if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229
    || event.ctrlKey || event.metaKey || event.altKey
    || event.key.length < 2 || !/[^\u0000-\u007f]/u.test(event.key) || /\p{Cc}/u.test(event.key)) return true;

  event.preventDefault();
  send(event.key);
  return false;
}
