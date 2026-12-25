// The codes for colours and titles that commands print for a terminal.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g;
export const plainText = (text: string) => text.replace(ANSI, '');
