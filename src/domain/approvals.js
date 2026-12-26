/**
 * Everything that waits for a decision, whatever it is about. Areas register with
 * a letter that forms the reference, for example L12.
 */
export function createApprovals() {
  const areas = new Map();
  return {
    register: (letter, area) => areas.set(letter, area),
    pending: (actor) => [...areas].flatMap(([letter, area]) => area.pending(actor).map((entry) => ({ ...entry, ref: `${letter}${entry.id}` }))),
    letters: () => [...areas.keys()],
    decide(actor, letter, id, input) {
      return areas.get(letter).decide(actor, id, input);
    },
  };
}
