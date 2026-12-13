import type { LanguageProfile } from './types';

const english: LanguageProfile = {
  id: 'en', version: 2, name: 'English',
  characters: Array.from('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`~!@#$%^&*()_+-=[]\\{}|;\':\",./<>?'),
  paper: {
    cellWidth: 120, cellHeight: 112, promptSize: 58, gap: 20,
    guides: { top: 0.18, middle: 0.43, baseline: 0.69 },
    arrangement: 'row', axis: 'vertical', direction: 'ltr',
  },
};
const japanese: LanguageProfile = {
  id: 'ja', version: 1, name: '日本語',
  characters: Array.from(
    'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん' +
    'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉっゃゅょゔ' +
    'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン' +
    'ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポァィゥェォッャュョヴー' +
    '一二三四五六七八九十百千万円日月火水木金土上下左右中大小山川田人口目耳手足力男女子学先生年本名文字',
  ),
  paper: {
    cellWidth: 108, cellHeight: 108, promptSize: 60, gap: 18,
    guides: { top: 0, middle: 0.5, baseline: 1 },
    arrangement: 'column', axis: 'horizontal', direction: 'rtl',
  },
};
export const profiles = { en: english, ja: japanese };
