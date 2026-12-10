import type { Note } from "../store/useNotes";
import { normalizeCategoryKey } from "./groupNotes";

export function compareNotes(a: Note, b: Note) {
  if (a.position - b.position === 0) {
   if (a.createdAt - b.createdAt === 0) {
    return a.id > b.id ? 1 : -1;
   } else {
    return a.createdAt - b.createdAt < 0 ? 1 : -1;

   }
  } else {
    return a.position - b.position > 0 ? 1 : -1;
  }
}

export function getNextTopPosition(notes: Note[], category: string | null) {
  const filtered = notes.filter(
    (note) => !note.isPinned && normalizeCategoryKey(note.category) === normalizeCategoryKey(category),
  );
  if (!filtered.length) return 0;
  let min = filtered[0].position;
  filtered.forEach((note) => {
    if (note.position < min) {
      min = note.position;
    }
  });
  return min - 1
}


export function calcDropPosition(
  orderedNotes: Note[],
  activeId: string,
  overId: string | null,
): number | null {
  if (!overId || activeId === overId) return null;

  const toIndex = orderedNotes.findIndex((note) => note.id === overId);
  if (toIndex === -1) return null;

  const rest = orderedNotes.filter((note) => note.id !== activeId);
  if (rest.length === 0) return null;

  if (toIndex === 0) {
    return rest[0].position - 1;
  }
  if (toIndex >= rest.length) {
    return rest[rest.length - 1].position + 1;
  }

  return (rest[toIndex - 1].position + rest[toIndex].position) / 2;
}