import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_KEY = 'permissions';

export const Permissions = (...actions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, actions);