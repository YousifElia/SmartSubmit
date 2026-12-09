import { describe, expect, it, vi } from 'vitest';
import { addButtonKind, addEntries, type EntryNeed } from '@/core/autofill/expand';
import { discoverFields } from '@/core/autofill/fields';

function button(html: string): Element {
  document.body.innerHTML = html;
  return document.querySelector('[data-test]')!;
}

describe('addButtonKind', () => {
  it('reads what a button adds from its words, or from its section’s heading', () => {
    expect(addButtonKind(button('<button data-test>+ Add another job</button>'))).toBe('experience');
    expect(addButtonKind(button('<button data-test>Add Education</button>'))).toBe('education');
    expect(addButtonKind(button('<section><h3>Languages</h3><button data-test>Add</button></section>'))).toBe('languages');
    expect(addButtonKind(button('<section><h2>Work Experience</h2><div><button data-test>+ Add Another</button></div></section>'))).toBe('experience');
    expect(addButtonKind(button('<button data-test aria-label="Add Another Work Experience">Add Another</button>'))).toBe('experience');
  });

  it('leaves alone buttons that add something else, or say too little', () => {
    expect(addButtonKind(button('<button data-test>Add to cart</button>'))).toBeNull();
    expect(addButtonKind(button('<section><h3>Work Experience</h3><button data-test>Upload resume</button></section>'))).toBeNull();
    expect(addButtonKind(button('<section><h3>Websites</h3><button data-test>Add</button></section>'))).toBeNull();
    expect(addButtonKind(button('<section><h3>Work Experience</h3><button data-test>Add a reference</button></section>'))).toBeNull();
    expect(addButtonKind(button('<button data-test>Add</button>'))).toBeNull();
  });
});

describe('addEntries', () => {
  it('presses each add button until there are enough blocks, and stops at the limit', async () => {
    const have: EntryNeed = { experience: 1, education: 0, languages: 0 };
    const presses: string[] = [];
    const fake = (kind: keyof EntryNeed) => {
      const el = document.createElement('button');
      el.addEventListener('click', () => {
        presses.push(kind);
        have[kind]++;
      });
      return el;
    };
    const buttons = { experience: fake('experience'), education: fake('education') };
    const added = await addEntries({ experience: 3, education: 1, languages: 2 }, () => ({ ...have }), () => buttons);
    expect(added).toBe(3);
    expect(presses).toEqual(['experience', 'experience', 'education']);
    // No button for languages: nothing pressed for them.
    expect(have.languages).toBe(0);
  });

  it('gives up on a button that adds nothing', async () => {
    const dud = document.createElement('button');
    const added = await addEntries({ experience: 2, education: 0, languages: 0 }, () => ({ experience: 0, education: 0, languages: 0 }), () => ({ experience: dud }));
    expect(added).toBe(0);
  }, 10_000);
});

describe('field ids', () => {
  it('gives the fields of a copied block ids of their own', () => {
    // No layout here: give every element a box, as a browser would.
    const box = { x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 24, width: 200, height: 24, toJSON: () => ({}) } as DOMRect;
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([box] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box);
    document.body.innerHTML = `<form><div class="entry"><label for="t0">Job title</label><input id="t0"><label for="e0">Employer</label><input id="e0"></div></form>`;
    const form = document.querySelector('form')!;
    const before = discoverFields(form);
    // "Add another" that copies the last block, the way many sites do.
    const copy = form.querySelector('.entry')!.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('input').forEach((input, i) => (input.id = `copy${i}`));
    copy.querySelectorAll('label').forEach((label, i) => label.setAttribute('for', `copy${i}`));
    form.appendChild(copy);
    const after = discoverFields(form);
    expect(after).toHaveLength(4);
    expect(new Set(after.map((f) => f.uid)).size).toBe(4);
    // The original fields keep theirs.
    expect(after.slice(0, 2).map((f) => f.uid)).toEqual(before.map((f) => f.uid));
    vi.restoreAllMocks();
  });
});
