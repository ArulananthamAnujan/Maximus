// Week titles often carry their own number already ("Week 2: Formulas", "Module 3 – Pandas"),
// because the add-week box suggests that style and the AI planner writes "Module N: …".
// Adding our own "Week N:" in front of those reads "Week 2: Week 2: Formulas".
const NUMBERED = /^\s*(week|wk|module|unit|lesson|session|part|day|topic|chapter|section)\s*\d+/i;

/** True when the title already starts with its own number, such as "Week 2" or "Module 3". */
export const hasOwnNumber = (title: string): boolean => NUMBERED.test(title);

/** "Week 2: Formulas", or the title unchanged when it already starts with its own number. */
export function weekLabel(index: number, title: string): string {
  return hasOwnNumber(title) ? title : `Week ${index + 1}: ${title}`;
}
