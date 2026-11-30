import sharp from 'sharp';

/** The plain colours the sample pictures are drawn in. */
type Colour = 'red' | 'green' | 'blue' | 'white' | 'black';

const colours: Record<Colour, [number, number, number]> = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  white: [255, 255, 255],
  black: [0, 0, 0],
};

/** What a picture looks like: its format, size, and the colour at any point. */
export interface Look {
  format: string | undefined;
  width: number;
  height: number;
  /** The plain colour nearest to the pixel at (`x`, `y`), counted from the top-left. */
  colourAt(x: number, y: number): Colour;
}

/** Decodes a picture to look at it as a person would, never at its bytes. */
export async function lookAt(picture: Buffer): Promise<Look> {
  const { format } = await sharp(picture).metadata();
  const { data, info } = await sharp(picture)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    format,
    width: info.width,
    height: info.height,
    colourAt(x, y) {
      const start = (y * info.width + x) * info.channels;
      const pixel = [...data.subarray(start, start + 3)];
      const distance = (colour: Colour) =>
        colours[colour].reduce((sum, value, i) => sum + Math.abs(value - (pixel[i] ?? 0)), 0);
      const names = Object.keys(colours) as Colour[];
      return names.reduce((nearest, name) => (distance(name) < distance(nearest) ? name : nearest));
    },
  };
}
