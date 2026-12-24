/**
 * A start model page, on the Plugins page's row of a harness's start model:
 * the model every run's session of the harness starts on, a drop-down of the
 * models the chat box's picker offers, by provider, with dsh's default first,
 * and its reasoning efforts, with the model's own first; saved together, as
 * dsh's settings pages save, with the shared settings form.
 * @module @sleepymug/dsh-tau/client/start-model/page
 */

import {useEffect} from 'react';
import type {ReactNode} from 'react';
import {SettingsForm} from '@deepseek-ai/dsh-client-ui-primitives';
import type {Translate} from '@deepseek-ai/dsh-client-ui-slots';
import {routeKey} from './catalog.ts';
import type {StartModelState} from './controller.ts';
import type {StartModelKey} from './locales.ts';
import {classes} from './styles.ts';

/** What the page acts with, which the plugin injects (./index.ts). */
export interface StartModelFace {
  load(): void;
  chooseModel(key: string): void;
  chooseEffort(id: string): void;
  save(): void;
  discard(): void;
}

/** What the page is given: the view to show, its strings and its state. */
export interface StartModelPageProps extends StartModelFace {
  readonly view: 'summary' | 'page';
  readonly t: Translate<StartModelKey>;
  useStartModel<S>(selector: (state: StartModelState) => S): S;
}

/** What each part of the page is given of it, with the state it shows. */
interface PartProps extends Pick<StartModelPageProps, 't'> {
  readonly state: StartModelState;
}

/** A drop-down of the page: whether it is off, and what a choice does. */
interface FieldProps extends PartProps {
  readonly disabled: boolean;
  choose(value: string): void;
}

/** The page, or its summary on the Plugins page's row. */
export function StartModelPage(props: StartModelPageProps): ReactNode {
  const {t, view} = props;
  const state = props.useStartModel(snapshot => snapshot);
  useEffect(() => {
    if (view === 'page') props.load();
  }, [view]);
  if (view === 'summary') return t('summary');
  const disabled = !state.writable || state.saving;
  return (
    <SettingsForm
      labels={{
        unavailable: t('unavailable'),
        readOnly: t('readOnly'),
        saveFailed: t('saveFailed'),
        save: t('save'),
        saving: t('saving'),
      }}
      state={state}
      onSave={props.save}
      onDiscard={props.discard}
    >
      <div className={classes.fields}>
        <p className={classes.hint}>{t('hint')}</p>
        <ModelField
          t={t}
          state={state}
          disabled={disabled}
          choose={props.chooseModel}
        />
        <EffortField
          t={t}
          state={state}
          disabled={disabled}
          choose={props.chooseEffort}
        />
        <Notices t={t} state={state} load={props.load} />
      </div>
    </SettingsForm>
  );
}

/** The models offered, by provider, dsh's default first. */
function ModelField({t, state, disabled, choose}: FieldProps): ReactNode {
  const {groups, unavailable, defaultModel} = state.choices;
  return (
    <label className={classes.field}>
      <span className={classes.label}>{t('modelLabel')}</span>
      <select
        className={classes.select}
        value={state.route === null ? '' : routeKey(state.route)}
        disabled={disabled}
        onChange={event => {
          choose(event.target.value);
        }}
      >
        <option value="">
          {defaultModel === undefined
            ? t('modelDefaultUnnamed')
            : t('modelDefault', {name: defaultModel.name})}
        </option>
        {groups.map(group => (
          <optgroup key={group.provider} label={group.name}>
            {group.models.map(model => (
              <option key={model.key} value={model.key}>
                {model.name}
              </option>
            ))}
          </optgroup>
        ))}
        {unavailable === undefined ? null : (
          <optgroup label={t('unavailableGroup')}>
            <option value={unavailable.key}>{unavailable.name}</option>
          </optgroup>
        )}
      </select>
    </label>
  );
}

/**
 * The reasoning efforts of the model shown, its own first; nothing for a model
 * that has none, unless one is chosen.
 */
function EffortField({t, state, disabled, choose}: FieldProps): ReactNode {
  const {effort: chosen} = state;
  const {efforts, defaultEffort} = state.efforts;
  if (efforts.length === 0 && chosen === null) return null;
  const own = efforts.find(effort => effort.id === defaultEffort);
  const offered = efforts.some(effort => effort.id === chosen);
  return (
    <label className={classes.field}>
      <span className={classes.label}>{t('effortLabel')}</span>
      <select
        className={classes.select}
        value={chosen ?? ''}
        disabled={disabled}
        onChange={event => {
          choose(event.target.value);
        }}
      >
        <option value="">
          {own === undefined
            ? t('effortDefaultUnnamed')
            : t('effortDefault', {name: own.name})}
        </option>
        {efforts.map(effort => (
          <option key={effort.id} value={effort.id}>
            {effort.name}
          </option>
        ))}
        {offered || chosen === null ? null : (
          <option value={chosen}>{t('effortUnavailable', {id: chosen})}</option>
        )}
      </select>
    </label>
  );
}

/** How the catalog's load went, and whether the draft conflicts. */
function Notices({
  t,
  state,
  load,
}: PartProps & Pick<StartModelFace, 'load'>): ReactNode {
  return (
    <>
      {state.catalogStatus === 'loading' ? (
        <p className={classes.notice} role="status">
          {t('loading')}
        </p>
      ) : null}
      {state.catalogStatus === 'error' ? (
        <div className={classes.alert} role="alert">
          <span>{t('loadFailed')}</span>
          <button type="button" onClick={load}>
            {t('retry')}
          </button>
        </div>
      ) : null}
      {state.catalogPartial ? (
        <p className={classes.notice}>{t('partial')}</p>
      ) : null}
      {state.conflicted ? (
        <p className={classes.notice} role="status">
          {t('conflict')}
        </p>
      ) : null}
    </>
  );
}
