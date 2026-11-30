import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InvestigationNotesController } from './investigation-notes.controller';
import { InvestigationNotesService } from './investigation-notes.service';

@Module({
  imports: [AuthModule],
  controllers: [InvestigationNotesController],
  providers: [InvestigationNotesService],
  exports: [InvestigationNotesService],
})
export class InvestigationNotesModule {}
