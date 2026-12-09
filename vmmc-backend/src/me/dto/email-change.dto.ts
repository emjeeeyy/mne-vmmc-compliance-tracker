import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';

const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** The code is shown in the email as "482 913"; spaces are dropped so it can be typed or pasted either way. */
const withoutSpaces = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s+/g, '') : value);

/** Step 1: the address the person wants. A code is emailed to it; nothing is changed yet. */
export class RequestEmailChangeDto {
  @ApiProperty({ example: 'name@example.com' })
  @Transform(trimText)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

/** Step 2: the pass the first step returned, and the six digits that only the new inbox received. */
export class ConfirmEmailChangeDto {
  @ApiProperty({ description: 'The changeToken returned by POST /me/email-change.' })
  @IsString()
  @MaxLength(2000)
  changeToken!: string;

  @ApiProperty({ example: '482913' })
  @Transform(withoutSpaces)
  @Matches(/^\d{6}$/, { message: 'code must be the 6 digits from the email' })
  code!: string;
}
