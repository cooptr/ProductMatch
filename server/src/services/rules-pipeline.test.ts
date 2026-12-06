import { describe, expect, it } from 'vitest';
import { consultAxioms } from './axioms-client.js';
import { extractTraitsFromLikedItems } from './llm.js';

describe('rules pipeline', () => {
  it('updates extracted traits, category, and selected laws across items and categories', async () => {
    const barrierTraits = await extractTraitsFromLikedItems([{ id: '1', name: 'rhode Glazing Milk' }]);
    const acneTraits = await extractTraitsFromLikedItems([
      { id: '2', name: 'Salicylic Acid Acne Cleanser + Retinol Serum' },
    ]);
    const headphoneTraits = await extractTraitsFromLikedItems([{ id: '3', name: 'Sony WH-1000XM5 ANC Headphones' }]);

    expect(barrierTraits.category).toBe('skincare-actives');
    expect(barrierTraits.features).toContain('ceramides');
    expect(acneTraits.features).toContain('salicylic acid');
    expect(acneTraits.features).toContain('retinoid');
    expect(headphoneTraits.category).toBe('headphones');

    const barrierConsult = await consultAxioms(barrierTraits.category, barrierTraits.features.join(' '));
    const acneConsult = await consultAxioms(acneTraits.category, acneTraits.features.join(' '));
    const headphoneConsult = await consultAxioms(headphoneTraits.category, headphoneTraits.features.join(' '));

    expect(barrierConsult.laws.map((l) => l.id)).not.toEqual(acneConsult.laws.map((l) => l.id));
    expect(headphoneConsult.laws[0]?.id).toBe('HP.L1.ANC.001');
  });
});
