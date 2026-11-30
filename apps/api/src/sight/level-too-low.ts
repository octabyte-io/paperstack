import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ProblemException, problemContent } from '../api-pattern/problem.js';

/**
 * The refusal of someone who can see the folder but whose level there is too low (see the ADR on
 * folder levels being checked inside Sight). It never names the missing level.
 */
export const levelTooLow = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'level_too_low',
    "Your level in this folder doesn't allow this.",
  );

/** Documents an endpoint's `403 level_too_low` answer. */
export const LevelTooLowResponse = () =>
  ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: "The caller's level in the folder doesn't allow this (level_too_low)",
    content: problemContent,
  });
