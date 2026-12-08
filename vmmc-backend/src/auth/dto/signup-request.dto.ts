import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** The shape only; what each value may be is checked in auth/signup-request-form.ts, which words it for the form. */
export class SignupRequestDto {
  @ApiProperty({ description: 'Short-lived pass returned by /auth/signup/verify for an address not on the staff list.' })
  @IsString()
  @MinLength(1)
  requestToken: string;

  @ApiProperty({ example: 'Liza Santos' })
  @IsString()
  @MaxLength(200)
  fullName: string;

  @ApiProperty({ description: 'One of the departments returned with the pass.' })
  @IsString()
  @MaxLength(64)
  departmentId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  jobTitle?: string;

  @ApiProperty({ example: '1996-05-14' })
  @IsString()
  @MaxLength(10)
  birthDate: string;

  @ApiProperty({ example: '2026-11-02' })
  @IsString()
  @MaxLength(10)
  dateHired: string;

  @ApiPropertyOptional({ example: '09171234567' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  mobileNumber?: string;
}
