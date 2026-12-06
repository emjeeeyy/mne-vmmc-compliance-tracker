import {
  BadRequestException,
  Controller,
  Get,
  Param,
  PipeTransform,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Injectable,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import type { EmployeeContext } from '../auth/types/role';
import { ImportsService } from './imports.service';
import { IMPORT_KINDS, MAX_IMPORT_BYTES } from './types';
import type { ImportKind } from './types';

@Injectable()
export class ParseImportKindPipe implements PipeTransform<string, ImportKind> {
  transform(value: string): ImportKind {
    const kind = (value ?? '').toUpperCase().replace(/-/g, '_') as ImportKind;
    if (!IMPORT_KINDS.includes(kind)) {
      throw new BadRequestException(`Unknown kind of import "${value}". Use one of: ${IMPORT_KINDS.join(', ')}.`);
    }
    return kind;
  }
}

const FILE_BODY = {
  schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
};

/** Loading the logbook data into the registry (paper section 3.7). ADMIN only: it writes health records for other people. */
@ApiTags('imports')
@ApiBearerAuth('access-token')
@Controller('imports')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles('ADMIN')
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  /** The kinds of file, with each one's columns and an example value, for the import window's help and its template download. */
  @Get('kinds')
  kinds() {
    return this.importsService.kinds();
  }

  /** Reads the file and reports every problem and what would be saved. Saves nothing. */
  @Post('check/:kind')
  @ApiParam({ name: 'kind', enum: IMPORT_KINDS })
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILE_BODY)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES } }))
  check(@Param('kind', ParseImportKindPipe) kind: ImportKind, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.importsService.check(kind, file);
  }

  /** Checks the file again and, only if it has no errors, saves all of it. */
  @Post('commit/:kind')
  @ApiParam({ name: 'kind', enum: IMPORT_KINDS })
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILE_BODY)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES } }))
  commit(@CurrentUser() actor: EmployeeContext, @Param('kind', ParseImportKindPipe) kind: ImportKind, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.importsService.commit(actor, kind, file);
  }
}
