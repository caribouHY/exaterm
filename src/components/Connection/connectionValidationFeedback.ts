export type ValidationFeedback<Field extends PropertyKey> = {
  fields: ReadonlyMap<Field, "edited" | "left">;
  attempted: boolean;
};

export function emptyValidationFeedback<Field extends PropertyKey>(): ValidationFeedback<Field> {
  return { fields: new Map(), attempted: false };
}

export function editValidationField<Field extends PropertyKey>(
  feedback: ValidationFeedback<Field>,
  field: Field
): ValidationFeedback<Field> {
  if (feedback.fields.has(field)) return feedback;
  return { ...feedback, fields: new Map(feedback.fields).set(field, "edited") };
}

export function leaveValidationField<Field extends PropertyKey>(
  feedback: ValidationFeedback<Field>,
  field: Field
): ValidationFeedback<Field> {
  if (feedback.fields.get(field) !== "edited") return feedback;
  return { ...feedback, fields: new Map(feedback.fields).set(field, "left") };
}

export function visibleValidationErrors<Errors extends object, Field extends PropertyKey>(
  errors: Errors,
  feedback: ValidationFeedback<Field | keyof Errors>
): Partial<Errors> {
  if (feedback.attempted) return errors;

  return Object.fromEntries(
    Object.entries(errors).filter(
      ([field]) => feedback.fields.get(field as keyof Errors) === "left"
    )
  ) as Partial<Errors>;
}
