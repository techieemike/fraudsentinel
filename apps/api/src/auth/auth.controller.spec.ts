import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;

  const authServiceMock = {
    login: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: authServiceMock,
        },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('login', () => {
    it('should pass login credentials to AuthService', async () => {
      const loginInput = {
        email: 'admin@example.com',
        password: 'SecurePassword123!',
      };

      const loginResult = {
        accessToken: 'test-access-token',
        tokenType: 'Bearer',
        expiresIn: '15m',
        user: {
          id: 'user-id',
          email: 'admin@example.com',
          name: 'Test Admin',
          role: 'SUPER_ADMIN',
          orgId: null,
        },
      };

      authServiceMock.login.mockResolvedValue(loginResult);

      await expect(controller.login(loginInput)).resolves.toEqual(
        loginResult,
      );

      expect(authServiceMock.login).toHaveBeenCalledWith(loginInput, 'unknown');
      expect(authServiceMock.login).toHaveBeenCalledTimes(1);
    });
  });

  describe('getProfile', () => {
    it('should return the authenticated user profile', () => {
      const user = {
        id: 'user-id',
        email: 'admin@example.com',
        name: 'Test Admin',
        role: 'SUPER_ADMIN',
        orgId: null,
        phoneLoginEnabled: false,
      };

      expect(controller.getProfile({ user })).toEqual({ user });
    });
  });
});
