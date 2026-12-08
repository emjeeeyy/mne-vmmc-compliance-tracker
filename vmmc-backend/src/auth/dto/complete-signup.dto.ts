import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class CompleteSignupDto {
  @ApiProperty({ description: 'Short-lived pass returned by /auth/signup/verify.' })
  @IsString()
  @MinLength(1)
  signupToken: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password: string;
}
