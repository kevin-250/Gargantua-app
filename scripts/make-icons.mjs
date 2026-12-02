// Builds assets/icon.png (512) and assets/icon.ico (16-256) from assets/icon-source.png. Run: npm run icons
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import { writeFile } from 'node:fs/promises';

// The source art sits on solid black: trim to the tile, then cut its rounded corners to transparency.
const S = 1024;
const tile = await sharp('assets/icon-source.png').trim({ background: '#000', threshold: 40 }).resize(S, S, { fit: 'fill' }).toBuffer();
const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><rect x="4" y="4" width="${S - 8}" height="${S - 8}" rx="${S * 0.21}" fill="#fff"/></svg>`);
const icon = await sharp(tile).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
const png = (size) => sharp(icon).resize(size, size).png().toBuffer();

await writeFile('assets/icon.png', await png(512));
const sizes = [16, 24, 32, 48, 64, 128, 256];
await writeFile('assets/icon.ico', await pngToIco(await Promise.all(sizes.map(png))));
console.log('assets/icon.png, assets/icon.ico written');
