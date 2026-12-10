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

/** What a department request in the administrator's list (and a person's own list) shows for a code: "Pulmonary Medicine (PUL)", the
 * same way the dropdown showed it. When the department is not in the list (an old request, a department since removed, or the list
 * was not read) the code is shown as it was sent, so a request can always be read and decided. */
export function departmentLabel(code: string, list: DepartmentOption[] | null | undefined): string {
  const wanted = code.trim().toUpperCase()
  if (wanted === '') return code
  const found = list?.find((d) => d.code.trim().toUpperCase() === wanted)
  return found ? `${found.name} (${found.code})` : code
}
