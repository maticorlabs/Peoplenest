// Errors that are meant for the user. Everything else is an internal error.
export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    if (fields) this.fields = fields;
  }
}

export const invalid = (message, fields) => new AppError(400, 'invalid', message, fields);
export const invalidField = (field, message) => new AppError(400, 'invalid', message, { [field]: message });
export const signInNeeded = (message = 'Please sign in.') => new AppError(401, 'sign_in', message);
export const forbidden = (message = 'You are not allowed to do this.') => new AppError(403, 'forbidden', message);
export const notFound = (what = 'This entry') => new AppError(404, 'not_found', `${what} was not found.`);
export const conflict = (message, code = 'conflict') => new AppError(409, code, message);
