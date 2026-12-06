import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  MAX_NAME_LENGTH,
  NAME_BLANK_MESSAGE,
  NAME_CHARACTERS_MESSAGE,
  NAME_PATTERN,
  NAME_TOO_LONG_MESSAGE,
  trimString,
} from '../../common/person-name';

export class UpdateProfileDto {
  @ApiPropertyOptional({ maxLength: MAX_NAME_LENGTH })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1, { message: NAME_BLANK_MESSAGE })
  @MaxLength(MAX_NAME_LENGTH, { message: NAME_TOO_LONG_MESSAGE })
  @Matches(NAME_PATTERN, { message: NAME_CHARACTERS_MESSAGE })
  fullName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsPhoneNumber()
  phone?: string;
}
