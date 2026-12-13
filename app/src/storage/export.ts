import { Platform } from 'react-native';
import { booxDevice } from '../../modules/boox-device';

export async function saveAlphabetFile(filename: string, contents: string): Promise<boolean> {
  if (booxDevice) return booxDevice.saveAlphabetFile(filename,contents);
  if (Platform.OS!=='web') throw new Error('Alphabet export requires the Android app.');
  const url=URL.createObjectURL(new Blob([contents],{type:'application/json;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=filename;
  document.body.appendChild(link);
  try {link.click();} finally {link.remove();setTimeout(()=>URL.revokeObjectURL(url),60_000);}
  return true;
}
