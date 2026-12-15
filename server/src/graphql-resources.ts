/** Read-only GraphQL documents for Documents (secure documents) and Attendance Plus (parent view). */

export const ParentSecureDocumentsView = `
    query ParentSecureDocumentsView($input: ParentSecureDocumentsViewInput!) {
  parentSecureDocumentsView(input: $input) {
    documents {
      id
      mainSecureDocumentId
      documentTitle
      body
      sentAt
      signatureRequired
      deadline
      signed
      signedAt
      signerFullName
      completedOffline
      signatureExpired
      instituteId
      instituteType
      instituteName
      studentId
      studentName
      showDueDate
      reviewAndSignPath
      viewDocumentPath
    }
    instituteFilterOptions {
      instituteId
      instituteType
      instituteName
    }
    studentFilterOptions {
      studentKey
      studentName
    }
  }
}
    `;

export const AttendancePlusSchoolYearList = `
    query attendancePlusSchoolYearList($institute: InstituteInputType!, $studentId: Int, $permanentStudentUuid: String) {
  attendancePlusSchoolYearList(
    institute: $institute
    studentId: $studentId
    permanentStudentUuid: $permanentStudentUuid
  ) {
    id
    name
    active
    startDate
    endDate
  }
}
    `;

/** Parent-view fields only (staff-only fields such as tier, parents, sections and action history are omitted). */
export const AttendancePlusStudentProfile = `
    query AttendancePlusStudentProfile($institute: InstituteInputType!, $studentId: Int, $permanentStudentUuid: String, $schoolYearId: Int!) {
  attendancePlusStudentProfile(
    institute: $institute
    studentId: $studentId
    permanentStudentUuid: $permanentStudentUuid
    schoolYearId: $schoolYearId
  ) {
    studentId
    studentName
    externalId
    grade
    schoolId
    schoolName
    daysEnrolled
    daysAbsent
    excusedAbsences
    unexcusedAbsences
    totalDaysTardy
    totalPeriodsTardy
    attendanceRate
    longestStreak
    mostMissedDaysOfWeek
    enrollmentStart
    enrollmentEnd
  }
}
    `;

/** Day-level absence records from the SIS. */
export const AttendancePlusStudentDayHistory = `
    query attendancePlusStudentAttendanceCalendar($institute: InstituteInputType!, $studentId: Int, $permanentStudentUuid: String, $schoolYearId: Int!) {
  attendanceIngestionStudentAbsenceHistory(
    institute: $institute
    studentId: $studentId
    permanentStudentUuid: $permanentStudentUuid
    schoolYearId: $schoolYearId
  ) {
    attendanceDate
    normalizedAbsenceType
    sisAbsenceCode
    sisTitle
    sisDescription
    excludeFromDaysAbsent
    isSuspension
    value
    meridiem
  }
}
    `;

/** Combined day + period rows shown in the parent absence history table. */
export const AttendancePlusStudentAbsenceHistory = `
    query attendancePlusStudentAbsenceHistory($institute: InstituteInputType!, $studentId: Int, $permanentStudentUuid: String, $schoolYearId: Int!) {
  attendancePlusStudentAbsenceHistory(
    institute: $institute
    studentId: $studentId
    permanentStudentUuid: $permanentStudentUuid
    schoolYearId: $schoolYearId
  ) {
    attendanceDate
    duration
    period
    sectionName
    normalizedAbsenceType
    reason
  }
}
    `;
