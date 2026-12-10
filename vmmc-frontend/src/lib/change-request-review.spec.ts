import { describe, expect, it } from 'vitest'
import { ApiConnectionError, ApiError } from './api'
import { reviewFailedMessage } from './change-request-review'

const FALLBACK = 'Could not approve that request. Please try again.'

describe('reviewFailedMessage: what a failed Approve or Reject says', () => {
  it("gives the server's own sentence when it refused the request and said why", () => {
    const err = new ApiError(409, 'Conflict', { message: 'This request has already been reviewed.' })
    expect(reviewFailedMessage(err, FALLBACK)).toBe('This request has already been reviewed.')
  })

  it('gives the plain sentence when the refusal came without a reason', () => {
    expect(reviewFailedMessage(new ApiError(403, 'Forbidden', {}), FALLBACK)).toBe(FALLBACK)
    expect(reviewFailedMessage(new ApiError(404, 'Not Found', undefined), FALLBACK)).toBe(FALLBACK)
    expect(reviewFailedMessage(new ApiError(400, 'Bad Request', { message: '   ' }), FALLBACK)).toBe(FALLBACK)
  })

  it('gives the plain sentence when the reason is a list of validation messages, not one sentence', () => {
    expect(reviewFailedMessage(new ApiError(400, 'Bad Request', { message: ['a', 'b'] }), FALLBACK)).toBe(FALLBACK)
  })

  it('never shows a server fault to the person, even if the server sent a message', () => {
    expect(reviewFailedMessage(new ApiError(500, 'Internal Server Error', { message: 'duplicate key value' }), FALLBACK)).toBe(FALLBACK)
    expect(reviewFailedMessage(new ApiError(502, 'Bad Gateway', undefined), FALLBACK)).toBe(FALLBACK)
  })

  it('says the connection is slow when the request never completed', () => {
    expect(reviewFailedMessage(new ApiConnectionError(), FALLBACK)).toBe('Connection is slow — please try again.')
  })

  it('gives the plain sentence for anything else that went wrong', () => {
    expect(reviewFailedMessage(new Error('boom'), FALLBACK)).toBe(FALLBACK)
    expect(reviewFailedMessage('nope', FALLBACK)).toBe(FALLBACK)
  })
})
