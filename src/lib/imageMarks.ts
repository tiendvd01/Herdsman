// The place of an image in the text of a message. Claude Code and Codex write it the same way, so the models know it.
const IMAGE_MARK = /\[Image #(\d+)\]/g;

/** How the name of an image looks at its place in the text. */
export const IMAGE_NAME = 'rounded-sm bg-foreground/10 box-decoration-clone px-1';

export const imageMark = (number: number) => `[Image #${number}]`;

/** The parts of a text: at the even places what is written, at the odd ones the number of an image. */
export const splitImageMarks = (text: string) => text.split(IMAGE_MARK);

export const findImageMarks = (text: string) => Array.from(text.matchAll(IMAGE_MARK), (match) => ({ mark: match[0], from: match.index }));

/** `count`: how many images the message has. A mark with a higher number is only text. */
export const withoutImageMarks = (text: string, count = Infinity) =>
  text.replace(IMAGE_MARK, (mark, number) => Number(number) <= count ? '' : mark);

/** Counts the images from 1 in the order of the text. Gives the text and the images that are in it. */
export function numberImages<T extends { mark?: string }>(text: string, images: readonly T[]) {
  const placed: T[] = [];
  const numbered = text.replace(IMAGE_MARK, (mark) => {
    const image = images.find((item) => item.mark === mark);
    if (!image) return mark;
    if (!placed.includes(image)) placed.push(image);
    return imageMark(placed.indexOf(image) + 1);
  });
  return { text: numbered, images: placed };
}
