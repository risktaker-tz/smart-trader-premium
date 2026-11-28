import React from 'react';
import { getCardLabels } from '@/components/shared/utils/constants';
import { getContractTypeDisplay } from '@/constants/contract';
import type { TContractOptions } from '@/components/shared/utils/contract/contract-types';

export type TGenericObjectType = {
    [key: string]: React.ReactNode;
};
export type TGetCardLables = () => ReturnType<typeof getCardLabels>;

export type TGetContractTypeDisplay = (
    type: string,
    options: TContractOptions
) => ReturnType<typeof getContractTypeDisplay>;

export type TItem = {
    id: string;
    value: Array<TItem> | string;
};

export type TTableRowItem =
    | {
          message?: string;
          component?: React.ReactElement;
      }
    | string;

export type TRow = { [key: string]: any };

// Row payload rendered by the data-list rows. Lives in common.types so both
// data-list variants (components/data-list and components/shared_ui/data-list)
// can import it from one place.
export type TSource = TRow;

export type TPassThrough = { isTopUp: (item: TRow) => boolean };

export type TDatePickerOnChangeEvent = {
    date?: string;
    duration?: number | null | string;
    target?: { name?: string; value?: number | string | moment.Moment | null };
};
