import type { Note } from "../store/useNotes";

export interface NoteFolderGroup {
  name: string;
  notes: Note[];
}

export interface GroupedNotes {
  folders: NoteFolderGroup[];
  rootNotes: Note[];
}

export function normalizeCategoryKey(category: string | null | undefined): string {
  return (category ?? "").trim().toLowerCase();
}

export function groupNotes(
  notes: Note[],
  draftFolders: string[],
  hideEmptyFolders: boolean,
): GroupedNotes {
  const rootNotes: Note[] = [];
  const folderMap = new Map<string, NoteFolderGroup>();

  for (const rawName of draftFolders) {
    const cleanName = rawName.trim();
    const key = cleanName.toLowerCase();
    if (!key || folderMap.has(key)) continue;

    folderMap.set(key, { name: cleanName, notes: [] });
  }

  for (const note of notes) {
    const cleanName = (note.category ?? "").trim();
    const key = cleanName.toLowerCase();

    if (!key) {
      rootNotes.push(note);
      continue;
    }

    let group = folderMap.get(key);
    if (!group) {
      group = { name: cleanName, notes: [] };
      folderMap.set(key, group);
    }

    group.notes.push(note);
  }

  let folders = Array.from(folderMap.values());
  if (hideEmptyFolders) {
    folders = folders.filter((folder) => folder.notes.length > 0);
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));

  return { folders, rootNotes };
}
