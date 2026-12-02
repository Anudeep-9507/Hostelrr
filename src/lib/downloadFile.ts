import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function readAsDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read file'));
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsDataURL(blob);
  });
}

/** Save on web; use Android's system save/share chooser from app-private cache on native. */
export async function downloadFile(file: Blob | string, filename: string) {
  const blob = typeof file === 'string'
    ? await (await fetch(file)).blob()
    : file;

  if (Capacitor.getPlatform() === 'android') {
    const dataUrl = await readAsDataUrl(blob);
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const safeName = filename.replace(/[\\/:*?"<>|]/g, '-');
    const { uri } = await Filesystem.writeFile({
      path: `hostelrr-downloads/${safeName}`,
      data: base64,
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({
      title: filename,
      files: [uri],
      dialogTitle: 'Save or share file',
    });
    return 'shared' as const;
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded' as const;
}
