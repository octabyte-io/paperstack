import { describe, expect, it } from 'vitest';
import {
  backStep,
  contentsLine,
  folderAddress,
  folderTree,
  isDocumentsPage,
  placeName,
  trailOf,
} from './folder-tree';

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  parentId,
  name,
  limited: false,
  documentCount: 0,
  level: 'delete' as const,
  createdAt: '2026-10-12T09:00:00.000Z',
  updatedAt: '2026-10-12T09:00:00.000Z',
});

/** The tree as names, each branch as `[name, children]`, for reading the shape at a glance. */
type Shape = [string, Shape[]];
const shapeOf = (nodes: ReturnType<typeof folderTree>['top']): Shape[] =>
  nodes.map((node) => [node.folder.name, shapeOf(node.children)]);

describe('the folder tree', () => {
  it('is empty without folders', () => {
    const tree = folderTree([]);

    expect(tree.top).toEqual([]);
    expect(tree.find('a')).toBeUndefined();
  });

  it('nests each folder under its parent, whatever order the list comes in', () => {
    const tree = folderTree([
      folder('acme', 'Acme Corp', 'clients'),
      folder('contracts', 'Contracts', 'acme'),
      folder('clients', 'Clients'),
      folder('taxes', 'Taxes'),
    ]);

    expect(shapeOf(tree.top)).toEqual([
      ['Clients', [['Acme Corp', [['Contracts', []]]]]],
      ['Taxes', []],
    ]);
    expect(tree.find('contracts')?.parent?.folder.name).toBe('Acme Corp');
  });

  it('orders folders A to Z ignoring capitals, with numbers in number order', () => {
    const tree = folderTree([
      folder('10', 'Invoices 10'),
      folder('b', 'banking'),
      folder('2', 'Invoices 2'),
      folder('a', 'Archive'),
      folder('c', 'Contracts'),
    ]);

    expect(shapeOf(tree.top).map(([name]) => name)).toEqual([
      'Archive',
      'banking',
      'Contracts',
      'Invoices 2',
      'Invoices 10',
    ]);
  });

  it('keeps a folder whose parent is missing from the list at the top, so nothing is lost', () => {
    const tree = folderTree([folder('orphan', 'Orphan', 'gone')]);

    expect(shapeOf(tree.top)).toEqual([['Orphan', []]]);
  });
});

describe('a folder address', () => {
  it('is /folders/<id>', () => {
    expect(folderAddress('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).toBe(
      '/folders/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    );
  });
});

describe('the trail above the title', () => {
  const tree = folderTree([
    folder('clients', 'Clients'),
    { ...folder('acme', 'Acme Corp', 'clients'), limited: true },
    folder('contracts', 'Contracts', 'acme'),
  ]);

  it('starts at Documents and links each folder above the open one, saying which are limited', () => {
    expect(trailOf(tree.find('contracts'))).toEqual([
      { label: 'Documents', href: '/' },
      { label: 'Clients', href: '/folders/clients', limited: false },
      { label: 'Acme Corp', href: '/folders/acme', limited: true },
    ]);
  });

  it('is just Documents in a top folder, and nothing at the top itself', () => {
    expect(trailOf(tree.find('clients'))).toEqual([{ label: 'Documents', href: '/' }]);
    expect(trailOf(undefined)).toEqual([]);
  });

  it('shrinks on phones to a back link to the parent', () => {
    expect(backStep(trailOf(tree.find('contracts')))).toEqual({
      label: 'Acme Corp',
      href: '/folders/acme',
      limited: true,
    });
    expect(backStep(trailOf(tree.find('clients')))).toEqual({ label: 'Documents', href: '/' });
    expect(backStep(trailOf(undefined))).toBeUndefined();
  });
});

describe('the contents line under the title', () => {
  it('counts folders and documents, leaving out what there is none of', () => {
    expect(contentsLine(2, 2)).toBe('2 folders · 2 documents');
    expect(contentsLine(1, 1)).toBe('1 folder · 1 document');
    expect(contentsLine(0, 3)).toBe('3 documents');
    expect(contentsLine(3, 0)).toBe('3 folders');
  });

  it('says so when there is nothing at all', () => {
    expect(contentsLine(0, 0)).toBe('Nothing here yet');
  });
});

describe('where uploads land', () => {
  it('adds the place to the contents line for someone who may upload', () => {
    expect(contentsLine(2, 2, 'Invoices')).toBe(
      '2 folders · 2 documents · uploads land in Invoices',
    );
    expect(contentsLine(0, 0, 'Invoices')).toBe('Nothing here yet · uploads land in Invoices');
  });

  it('names the open folder, or Documents at the top', () => {
    const tree = folderTree([folder('invoices', 'Invoices')]);

    expect(placeName(tree.find('invoices'))).toBe('Invoices');
    expect(placeName(undefined)).toBe('Documents');
  });

  it('counts the top and every folder page as the Documents page', () => {
    expect(isDocumentsPage('/')).toBe(true);
    expect(isDocumentsPage(folderAddress('invoices'))).toBe(true);
    expect(isDocumentsPage('/team')).toBe(false);
    expect(isDocumentsPage('/trash')).toBe(false);
  });
});
