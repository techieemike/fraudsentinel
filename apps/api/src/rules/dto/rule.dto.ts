import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  RULE_ACTIONS,
  RULE_FIELDS,
  RULE_MATCHES,
  RULE_OPERATORS,
} from '../rule-contract';
import type { RuleConditionValue } from '../rule-contract';

export class RuleConditionDto {
  @IsIn([...RULE_FIELDS])
  field!: (typeof RULE_FIELDS)[number];

  @IsIn([...RULE_OPERATORS])
  operator!: (typeof RULE_OPERATORS)[number];

  @IsDefined()
  value!: RuleConditionValue;
}

export class RuleDefinitionDto {
  @IsIn([...RULE_MATCHES])
  match: 'ALL' | 'ANY' = 'ALL';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RuleConditionDto)
  conditions!: RuleConditionDto[];
}

export class CreateRuleDto extends RuleDefinitionDto {
  @IsString()
  @Length(3, 80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  priority = 100;

  @IsOptional()
  @IsIn([...RULE_ACTIONS])
  action: 'REVIEW' | 'BLOCK' = 'REVIEW';

  @IsOptional()
  @IsBoolean()
  enabled = true;

  /** Platform administrators must name the tenant whose rule set is being changed. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;
}

export class UpdateRuleDto {
  @IsOptional()
  @IsString()
  @Length(3, 80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  priority?: number;

  @IsOptional()
  @IsIn([...RULE_ACTIONS])
  action?: 'REVIEW' | 'BLOCK';

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn([...RULE_MATCHES])
  match?: 'ALL' | 'ANY';

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RuleConditionDto)
  conditions?: RuleConditionDto[];
}

export class TestRuleDto extends RuleDefinitionDto {
  @IsObject()
  sample!: Record<string, unknown>;

  @IsOptional()
  @IsIn([...RULE_ACTIONS])
  action: 'REVIEW' | 'BLOCK' = 'REVIEW';
}

export class ListRulesDto {
  /** Platform administrators may narrow the rule inventory to one tenant. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  enabled?: boolean;
}
