// Fixed user-facing messages keyed by code. Pages never render text taken from the URL.
export const MEMBER_ERRORS: Record<string, string> = {
  mode: "That nomination method is not available for this election.",
  ineligible: "Your membership record does not meet the requirements to obtain a nomination form for this office.",
  position: "Nominations are not open for that office.",
  window: "Nomination forms can only be obtained during the issuance period shown in the timetable.",
  fee: "No fee is required for this election.",
  forbidden: "You do not have access to that form.",
  state: "This form can no longer be changed.",
  input: "Some required details are missing. Check the form and try again.",
  duplicate: "A payment for this form is already awaiting verification or has been verified.",
  no_file: "Attach your payment receipt.",
  upload_empty: "The file is empty.",
  upload_size: "The file is too large. Scan at a lower resolution or compress it, then try again.",
  upload_type: "Upload a PDF, JPG or PNG file.",
  missing: "That record was not found.",
  locked: "Your form is with your sponsors. Take it back to make changes.",
  closed: "The submission period is not open.",
  incomplete: "Complete everything in the checklist before submitting.",
  reason: "Give a short reason for declining.",
  decided: "You have already responded to this request.",
  sponsor_ineligible: "Your membership record no longer meets the requirements for a sponsor. Contact the Electoral Committee.",
  upload_photo: "Upload the photograph as a JPG or PNG image.",
  upload_big: "The file is larger than 4 MB. Scan at a lower resolution or compress the PDF.",
  no_doc: "Choose a file to upload.",
  withdraw_confirm: "Type WITHDRAW to confirm.",
  final_published: "The final list has been published. Contact the Electoral Committee to withdraw.",
  response: "Write your response.",
  answered: "You have already responded.",
  late: "The deadline for this response has passed. Contact the Electoral Committee.",
  declare: "Tick the declaration to continue.",
};

export function memberError(code?: string) {
  return code ? MEMBER_ERRORS[code] ?? null : null;
}
