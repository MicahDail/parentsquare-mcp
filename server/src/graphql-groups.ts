// GraphQL operation used by the React Groups page (/schools/:id/groups), from the web bundle GroupsIndex-*.js.
// Verified live 2026-12-13: accepts an optional studentId and then lists only that student's groups.
export const GetGroups = `query GetGroups($institute: InstituteInputType!, $studentId: ID = null) {
  groupsIndex(institute: $institute, studentId: $studentId) {
    list {
      hasGroups
      categorizedGroups {
        name
        groups {
          id
          name
          category
        }
      }
    }
  }
}`;
