import rawCards from './asva-cards.json';

export interface AsvaCard {
  id: string;
  category: string;
  title: string;
  image?: string;
  brief: string;
  openingQuestion: string;
  meaning: string;
}

export const ASVA_CARDS: AsvaCard[] = rawCards as AsvaCard[];

export function drawOneCard(excludeId?: string): AsvaCard {
  const pool = excludeId ? ASVA_CARDS.filter((card) => card.id !== excludeId) : ASVA_CARDS;
  const index = Math.floor(Math.random() * pool.length);
  return pool[index] || ASVA_CARDS[0];
}

export function cardImageUrl(image?: string) {
  if (!image) return '';
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  const clean = image.replace(/^\//, '');
  return base ? `${base}/${clean}` : `/${clean}`;
}
