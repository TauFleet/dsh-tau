/**
 * A start model page's copy, in the web client's built-in languages, English
 * and Chinese: the page's own, and a harness's wording of what its row is.
 * @module @sleepymug/dsh-tau/client/start-model/locales
 */

/** What a harness says of its row's page, in one language. */
export interface StartModelCopy {
  /** The row's summary on the Plugins page, such as what starts on it. */
  readonly summary: string;
  /** The page's hint above its fields. */
  readonly hint: string;
}

/** The dictionary namespace of the page of the row `row`. */
export function namespaceOf(row: string): `tau.start-model.${string}` {
  return `tau.start-model.${row}`;
}

/** The page's dictionary keys. */
export type StartModelKey =
  | keyof StartModelCopy
  | 'modelLabel'
  | 'modelDefault'
  | 'modelDefaultUnnamed'
  | 'unavailableGroup'
  | 'effortLabel'
  | 'effortDefault'
  | 'effortDefaultUnnamed'
  | 'effortUnavailable'
  | 'loading'
  | 'loadFailed'
  | 'retry'
  | 'partial'
  | 'conflict'
  | 'unavailable'
  | 'readOnly'
  | 'saveFailed'
  | 'save'
  | 'saving';

/** The English copy of the page of the row `row`, with `copy`. */
export function enOf(
  row: string,
  copy: StartModelCopy,
): Record<StartModelKey, string> {
  return {
    summary: copy.summary,
    hint: copy.hint,
    modelLabel: 'Model',
    modelDefault: "dsh's default ({name})",
    modelDefaultUnnamed: "dsh's default",
    unavailableGroup: 'Saved but currently unavailable',
    effortLabel: 'Reasoning effort',
    effortDefault: "The model's default ({name})",
    effortDefaultUnnamed: "The model's default",
    effortUnavailable: '{id} (not offered by this model)',
    loading: 'Loading models…',
    loadFailed: 'The models could not be loaded.',
    retry: 'Retry',
    partial: "Some providers' models could not be loaded.",
    conflict:
      'This setting was changed elsewhere while you edited it. Discard your edits to see it.',
    unavailable: `${row} is not loaded, so it cannot be configured right now.`,
    readOnly: 'This deployment stores settings read-only.',
    saveFailed:
      'The deployment did not accept this choice; it was left for you to correct.',
    save: 'Save',
    saving: 'Saving…',
  };
}

/** The Chinese copy of the page of the row `row`, with `copy`. */
export function zhOf(
  row: string,
  copy: StartModelCopy,
): Record<StartModelKey, string> {
  return {
    summary: copy.summary,
    hint: copy.hint,
    modelLabel: '模型',
    modelDefault: 'dsh 默认（{name}）',
    modelDefaultUnnamed: 'dsh 默认',
    unavailableGroup: '已保存但当前不可用',
    effortLabel: '推理等级',
    effortDefault: '模型默认（{name}）',
    effortDefaultUnnamed: '模型默认',
    effortUnavailable: '{id}（此模型不提供）',
    loading: '正在加载模型…',
    loadFailed: '模型加载失败。',
    retry: '重试',
    partial: '部分提供方的模型未能加载。',
    conflict: '编辑期间此设置已在别处更改。放弃编辑以查看。',
    unavailable: `${row} 未加载，暂时无法配置。`,
    readOnly: '此部署的设置为只读。',
    saveFailed: '部署未接受此选择，已保留以便修改。',
    save: '保存',
    saving: '正在保存…',
  };
}
