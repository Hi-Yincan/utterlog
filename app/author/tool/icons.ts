// Run with "bun app/author/tool/icons.ts". Generate every launcher size from
// the same original quill outline. Android also gets a maskable foreground.
import { join } from 'node:path';
import sharp from 'sharp';

const root = join(import.meta.dir,'..');
const android = join(root,'android/app/src/main/res');
const ink = '#185E49';
const feather = 'M28 70C25 49 47 28 83 21C81 35 76 46 72 50L58 53L68 56C60 66 47 72 37 72C45 61 57 48 69 38C53 46 38 60 28 70Z';
const shaft = 'M21 83C28 70 44 53 62 43C46 56 34 71 27 84C25 88 19 87 21 83Z';
const line = 'M44 79H76C80 79 80 85 76 85H44C40 85 40 79 44 79Z';

type Platform = 'ios' | 'macos' | 'android';
async function icon(platform: Platform, size: number, path: string) {
  const margin = platform === 'ios' ? 0 : platform === 'macos' ? 10 : 4;
  const radius = platform === 'ios' ? 0 : 21;
  const scale = (108 - margin*2)/108;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
    <defs><linearGradient id="paper" x1="0" x2="0.25" y1="0" y2="1">
      <stop offset="0" stop-color="#26775c"/><stop offset="1" stop-color="#114b3d"/>
    </linearGradient></defs>
    <g transform="translate(${margin} ${margin}) scale(${scale})">
      <rect width="108" height="108" rx="${radius}" fill="url(#paper)"/>
      <path d="${feather}${shaft}" fill="#fffdf1"/>
      <path d="${line}" fill="#a3dbbb"/>
    </g>
  </svg>`;
  const render = sharp(Buffer.from(svg));
  if (platform === 'ios') render.removeAlpha();
  await render.png().toFile(path);
}

for (const platform of ['ios','macos'] as const) {
  const dir = join(root,platform,'Runner/Assets.xcassets/AppIcon.appiconset');
  const {images} = await Bun.file(join(dir,'Contents.json')).json();
  const seen = new Set<string>();
  for (const {filename,size,scale} of images) {
    if (!filename || seen.has(filename)) continue;
    await icon(platform,parseFloat(size)*parseFloat(scale),join(dir,filename));
    seen.add(filename);
  }
}
// The blog build does not ship the Flutter project or require Flutter.
await icon('ios',180,join(root,'../admin/src/author/icons/apple-touch-icon.png'));
for (const [bucket,size] of Object.entries({mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192})) {
  await icon('android',size,join(android,'mipmap-'+bucket,'ic_launcher.png'));
}
await Bun.write(join(android,'drawable/author_quill.xml'),`<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <group android:pivotX="54" android:pivotY="54" android:scaleX="0.72" android:scaleY="0.72">
        <path android:fillColor="#FFFDF1" android:pathData="${feather}${shaft}" />
        <path android:fillColor="#A3DBBB" android:pathData="${line}" />
    </group>
</vector>
`);
await Bun.write(join(android,'values/author_colors.xml'),`<resources>
    <color name="author_ink">${ink}</color>
</resources>
`);
for (const version of [26,33]) {
  const mono = version >= 33 ? '\n    <monochrome android:drawable="@drawable/author_quill" />' : '';
  await Bun.write(join(android,`mipmap-anydpi-v${version}/ic_launcher.xml`),`<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/author_ink" />
    <foreground android:drawable="@drawable/author_quill" />${mono}
</adaptive-icon>
`);
}
