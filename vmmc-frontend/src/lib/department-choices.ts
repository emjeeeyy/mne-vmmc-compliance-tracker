/**
 * The department box in "Request a Change" used to be a text field ("Department (code, e.g. PUL)"): nobody knows the codes by heart,
 * and a typo was only refused after Submit. It is a dropdown of the real departments now. The person sees the name and the code; what
 * is sent is the code, which is what the server looks the department up by.
 */
export interface DepartmentOption {
  id: string
  name: string
  code: string
}

export interface DepartmentChoice {
  value: string
  label: string
}

/** In name order. A department with no code cannot be asked for by code, so it is left out. */
export function departmentChoices(list: DepartmentOption[]): DepartmentChoice[] {
  return list
    .filter((d) => d.code.trim() !== '')
    .map((d) => ({ value: d.code, label: `${d.name} (${d.code})` }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
