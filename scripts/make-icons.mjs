// Builds assets/icon.png (512) and assets/icon.ico (16-256) from assets/icon.svg. Run: npm run icons
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import { readFile, writeFile } from 'node:fs/promises';

// OS icons (taskbar, exe, notifications) crop the empty margin so the logo fills more of the square; the app's own svg keeps it.
const svg = Buffer.from((await readFile('assets/icon.svg', 'utf8')).replace('viewBox="0 0 256 256"', 'viewBox="16 16 224 224"'));
const png = (size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer();

await writeFile('assets/icon.png', await png(512));
const sizes = [16, 24, 32, 48, 64, 128, 256];
await writeFile('assets/icon.ico', await pngToIco(await Promise.all(sizes.map(png))));
console.log('assets/icon.png, assets/icon.ico written');
