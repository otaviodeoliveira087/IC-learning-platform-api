
import {
    IsString,
    IsBoolean,
    IsInt,
    IsEnum,
    IsArray,
    ValidateNested,
    Min,
    Max,
    IsOptional,
    ArrayMinSize,
    ArrayMaxSize,
    IsNotEmpty,
} from 'class-validator';

import { Type } from 'class-transformer';

export class CreateAlternativaDto {

    @IsString()
    @IsNotEmpty()
    texto!: string;

    @IsBoolean()
    correta!: boolean;

}

export class CreateQuestaoDto {

    @IsString()
    @IsNotEmpty()
    texto!: string;

    @IsArray()
    @ArrayMinSize(2)
    @ValidateNested({ each: true })
    @Type(() => CreateAlternativaDto)
    alternativas!: CreateAlternativaDto[];

}

export class CreateAvaliacaoDto {

    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(100)
    ava_questoes_por_tentativa?: number;

    @IsString()
    @IsNotEmpty()
    ava_titulo!: string;

    @IsEnum(["QUIZ", "PROVA"])
    ava_tipo!: "QUIZ" | "PROVA";

    @IsInt()
    @Min(1)
    ava_tempo_limite!: number;

    @IsBoolean()
    proctoring!: boolean;

    @IsInt()
    @Min(1)
    mod_id!: number;

    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(400)
    @ValidateNested({ each: true })
    @Type(() => CreateQuestaoDto)
    questoes!: CreateQuestaoDto[];

}

export class FinalizarProvaDto {

    @IsInt()
    tentativaId!: number;

    @IsArray()
    respostas!: {
        que_id: number;
        alt_id: number;
    }[];

}
