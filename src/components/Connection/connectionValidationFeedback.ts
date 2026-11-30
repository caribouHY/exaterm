export type ValidationFeedback<Field extends PropertyKey> = {
  fields: Partial<Record<Field, "edited" | "left">>;
  attempted: boolean;
};

export function emptyValidationFeedback<Field extends PropertyKey>(): ValidationFeedback<Field> {
  return { fields: {}, attempted: false };
}

export function editValidationField<Field extends PropertyKey>(
  feedback: ValidationFeedback<Field>,
  field: Field
): ValidationFeedback<Field> {
  if (feedback.fields[field]) return feedback;
  return { ...feedback, fields: { ...feedback.fields, [field]: "edited" } };
}

export function leaveValidationField<Field extends PropertyKey>(
  feedback: ValidationFeedback<Field>,
  field: Field
): ValidationFeedback<Field> {
  if (feedback.fields[field] !== "edited") return feedback;
  return { ...feedback, fields: { ...feedback.fields, [field]: "left" } };
}

export function visibleValidationErrors<Errors extends object>(
  errors: Errors,
  feedback: ValidationFeedback<keyof Errors>
): Partial<Errors> {
  if (feedback.attempted) return errors;

  const visible: Partial<Errors> = {};
  for (const field of Object.keys(errors) as (keyof Errors)[]) {
    if (feedback.fields[field] === "left") visible[field] = errors[field];
  }
  return visible;
}
