import type {
  BodyRegion,
  DurabilityMechanics,
  EquipmentSlot,
  ItemCategory,
  ItemEffect,
  ItemKind,
  ItemMechanics,
  ItemRequirement,
  MechanicalProperty,
  StorageMechanics,
} from '../shared/game/items.js';

const itemKinds: ItemKind[] = [
  'WEAPON', 'ARMOR', 'SHIELD', 'AMMUNITION', 'FOOD', 'DRINK', 'CONSUMABLE',
  'CONTAINER', 'BAG', 'TOOL', 'MATERIAL', 'ACCESSORY', 'MAGIC', 'TREASURE',
  'CLOTHING', 'GENERAL',
];
const itemCategories: ItemCategory[] = [
  'FOOD_AND_DRINK', 'CONTAINERS', 'TRAVEL', 'EXPLORATION', 'MELEE_WEAPONS',
  'RANGED_WEAPONS', 'AMMUNITION', 'ARMOR', 'CLOTHING_AND_ACCESSORIES',
  'POTIONS_AND_MEDICINE', 'TOOLS_AND_PROFESSIONS', 'MATERIALS',
  'MAGIC_AND_SPECIAL', 'TREASURE_AND_CURRENCY', 'OTHER',
];
const equipmentSlots: EquipmentSlot[] = [
  'HEAD', 'TORSO', 'SHOULDERS', 'HANDS', 'ARMS', 'LEGS', 'FEET',
  'MAIN_HAND', 'OFF_HAND', 'TWO_HANDS', 'BACK', 'WAIST', 'NECK', 'RING',
  'ACCESSORY',
];
const bodyRegions: BodyRegion[] = [
  'HEAD', 'TORSO', 'LEFT_ARM', 'RIGHT_ARM', 'LEFT_LEG', 'RIGHT_LEG',
];

type PropertyStatus = 'PENDING' | 'NOT_APPLICABLE' | 'CONFIGURED';

export default function CatalogMechanicsEditor({
  value,
  onChange,
}: {
  value: ItemMechanics;
  onChange: (next: ItemMechanics) => void;
}) {
  const kind = value.kind.status === 'CONFIGURED' ? value.kind.value : undefined;
  const equipmentValue = value.equipment.status === 'CONFIGURED' ? value.equipment.value : undefined;
  const requirementsValue = value.requirements.status === 'CONFIGURED' ? value.requirements.value : undefined;
  const weaponValue = value.weapon.status === 'CONFIGURED' ? value.weapon.value : undefined;
  const protectionValue = value.protection.status === 'CONFIGURED' ? value.protection.value : undefined;
  const ammunitionValue = value.ammunition.status === 'CONFIGURED' ? value.ammunition.value : undefined;
  const durabilityValue = value.durability.status === 'CONFIGURED' ? value.durability.value : undefined;
  const effectsValue = value.effects.status === 'CONFIGURED' ? value.effects.value : undefined;
  const storageValue = value.storage.status === 'CONFIGURED' ? value.storage.value : undefined;
  const setProperty = <K extends keyof ItemMechanics>(key: K, property: ItemMechanics[K]) => {
    onChange({ ...value, [key]: property });
  };
  const updatePropertyStatus = <T,>(
    key: keyof ItemMechanics,
    current: MechanicalProperty<T>,
    status: PropertyStatus,
    initialValue: T,
  ) => {
    const property: MechanicalProperty<T> = status === 'PENDING'
      ? { status }
      : status === 'NOT_APPLICABLE'
        ? { status }
        : {
            status,
            value: current.status === 'CONFIGURED' ? current.value : initialValue,
          };
    onChange({ ...value, [key]: property } as ItemMechanics);
  };
  const configuredOrStatus = (
    label: string,
    current: MechanicalProperty<unknown>,
    key: keyof ItemMechanics,
    initialValue: unknown,
  ) => (
    <StatusSelect
      label={label}
      status={current.status}
      allowNotApplicable
      onChange={(status) => updatePropertyStatus(key, current, status, initialValue)}
    />
  );
  const showEquipment = kind !== undefined || value.equipment.status !== 'PENDING';
  const showRequirements = kind !== undefined || value.requirements.status !== 'PENDING';
  const showWeapon = kind === 'WEAPON' || value.weapon.status !== 'PENDING';
  const showProtection = kind === 'ARMOR' || kind === 'SHIELD' || value.protection.status !== 'PENDING';
  const showAmmunition = kind === 'AMMUNITION' || value.ammunition.status !== 'PENDING';
  const showDurability = kind !== undefined || value.durability.status !== 'PENDING';
  const showConsumable = kind !== undefined || value.consumable.status !== 'PENDING';
  const showEffects = kind !== undefined || value.effects.status !== 'PENDING';
  const showStorage = kind !== undefined || value.storage.status !== 'PENDING';

  return (
    <section className="catalog-mechanics-editor">
      <h3>Propriedades mecânicas</h3>
      <fieldset>
        <legend>Classificação</legend>
        <label>Tipo mecânico
          <select
            value={kind ?? ''}
            onChange={(event) => setProperty(
              'kind',
              event.target.value
                ? { status: 'CONFIGURED', value: event.target.value as ItemKind }
                : { status: 'PENDING' },
            )}
          >
            <option value="">Não configurado</option>
            {itemKinds.map((itemKind) => <option key={itemKind} value={itemKind}>{itemKind}</option>)}
          </select>
        </label>
        <label>Categoria mecânica
          <select
            value={value.category.status === 'CONFIGURED' ? value.category.value : ''}
            onChange={(event) => setProperty(
              'category',
              event.target.value
                ? { status: 'CONFIGURED', value: event.target.value as ItemCategory }
                : { status: 'PENDING' },
            )}
          >
            <option value="">Não configurada</option>
            {itemCategories.map((itemCategory) => (
              <option key={itemCategory} value={itemCategory}>{itemCategory}</option>
            ))}
          </select>
        </label>
        <div>
          <strong>Subcategoria</strong>
          <StatusSelect
            label="Estado da subcategoria"
            status={value.subcategory.status}
            allowNotApplicable={false}
            onChange={(status) => setProperty(
              'subcategory',
              status === 'CONFIGURED'
                ? {
                    status,
                    value: value.subcategory.status === 'CONFIGURED' ? value.subcategory.value : '',
                  }
                : { status: 'PENDING' },
            )}
          />
          {value.subcategory.status === 'CONFIGURED' && (
            <input
              maxLength={80}
              required
              value={value.subcategory.value}
              onChange={(event) => setProperty('subcategory', {
                status: 'CONFIGURED',
                value: event.target.value,
              })}
            />
          )}
        </div>
      </fieldset>

      <fieldset>
        <legend>Limite mecânico de pilha</legend>
        {configuredOrStatus('Estado do limite', value.stackLimit, 'stackLimit', 1)}
        {value.stackLimit.status === 'CONFIGURED' && (
          <label>Limite
            <input
              type="number"
              min="1"
              step="1"
              value={value.stackLimit.value}
              onChange={(event) => setProperty('stackLimit', {
                status: 'CONFIGURED',
                value: Number(event.target.value),
              })}
            />
          </label>
        )}
      </fieldset>

      {showConsumable && (
        <fieldset>
          <legend>Consumo</legend>
          {configuredOrStatus('Estado do consumo', value.consumable, 'consumable', false)}
          {value.consumable.status === 'CONFIGURED' && (
            <label>
              <input
                type="checkbox"
                checked={value.consumable.value}
                onChange={(event) => setProperty('consumable', {
                  status: 'CONFIGURED',
                  value: event.target.checked,
                })}
              />
              Consumível
            </label>
          )}
        </fieldset>
      )}

      {showEquipment && (
        <fieldset>
          <legend>Equipamento e slots</legend>
          {configuredOrStatus('Estado do equipamento', value.equipment, 'equipment', {
            slots: [],
            handsRequired: 0,
          })}
          {equipmentValue && (
            <>
              <label>Slots ocupados
                <select
                  multiple
                  value={equipmentValue.slots}
                  onChange={(event) => setProperty('equipment', {
                    status: 'CONFIGURED',
                    value: {
                      ...equipmentValue,
                      slots: Array.from(event.currentTarget.selectedOptions, (option) => option.value as EquipmentSlot),
                    },
                  })}
                >
                  {equipmentSlots.map((slot) => <option key={slot} value={slot}>{slot}</option>)}
                </select>
              </label>
              <label>Mãos necessárias
                <select
                  value={equipmentValue.handsRequired}
                  onChange={(event) => setProperty('equipment', {
                    status: 'CONFIGURED',
                    value: { ...equipmentValue, handsRequired: Number(event.target.value) as 0 | 1 | 2 },
                  })}
                >
                  <option value={0}>Nenhuma</option>
                  <option value={1}>Uma</option>
                  <option value={2}>Duas</option>
                </select>
              </label>
            </>
          )}
        </fieldset>
      )}

      {showRequirements && (
        <fieldset>
          <legend>Requisitos</legend>
          {configuredOrStatus('Estado dos requisitos', value.requirements, 'requirements', [])}
          {requirementsValue && (
            <>
              {requirementsValue.map((requirement, index) => (
                <div className="catalog-mechanic-row" key={`requirement-${index}`}>
                  <select
                    aria-label={`Tipo do requisito ${index + 1}`}
                    value={requirement.kind}
                    onChange={(event) => updateRequirement(index, {
                      ...requirement,
                      kind: event.target.value as ItemRequirement['kind'],
                    }, value, setProperty)}
                  >
                    {['ATTRIBUTE', 'SKILL', 'LEVEL', 'OTHER'].map((kindOption) => (
                      <option key={kindOption} value={kindOption}>{kindOption}</option>
                    ))}
                  </select>
                  <input
                    aria-label={`Identificador do requisito ${index + 1}`}
                    maxLength={80}
                    required
                    value={requirement.code}
                    onChange={(event) => updateRequirement(index, {
                      ...requirement,
                      code: event.target.value,
                    }, value, setProperty)}
                  />
                  <select
                    aria-label={`Comparador do requisito ${index + 1}`}
                    value={requirement.comparator}
                    onChange={(event) => updateRequirement(index, {
                      ...requirement,
                      comparator: event.target.value as ItemRequirement['comparator'],
                    }, value, setProperty)}
                  >
                    {['MIN', 'MAX', 'EQUALS'].map((comparator) => (
                      <option key={comparator} value={comparator}>{comparator}</option>
                    ))}
                  </select>
                  <input
                    aria-label={`Valor do requisito ${index + 1}`}
                    type="number"
                    step="1"
                    value={requirement.value}
                    onChange={(event) => updateRequirement(index, {
                      ...requirement,
                      value: Number(event.target.value),
                    }, value, setProperty)}
                  />
                  <button type="button" onClick={() => setProperty('requirements', {
                    status: 'CONFIGURED',
                    value: value.requirements.status === 'CONFIGURED'
                      ? value.requirements.value.filter((_entry, entryIndex) => entryIndex !== index)
                      : [],
                  })}>Remover requisito</button>
                </div>
              ))}
              <button type="button" onClick={() => setProperty('requirements', {
                status: 'CONFIGURED',
                value: [...requirementsValue, {
                  kind: 'ATTRIBUTE',
                  code: '',
                  comparator: 'MIN',
                  value: 1,
                }],
              })}>Adicionar requisito</button>
            </>
          )}
        </fieldset>
      )}

      {showWeapon && (
        <fieldset>
          <legend>Arma</legend>
          {configuredOrStatus('Estado da arma', value.weapon, 'weapon', {
            damageExpression: '',
            damageType: '',
            range: 'ENGAGED',
            ammunitionType: { status: 'PENDING' },
          })}
          {weaponValue && (
            <>
              <label>Dados de dano (NdM)
                <input
                  required
                  pattern="[1-9][0-9]*d[1-9][0-9]*"
                  value={weaponValue.damageExpression}
                  onChange={(event) => setProperty('weapon', {
                    status: 'CONFIGURED',
                    value: { ...weaponValue, damageExpression: event.target.value },
                  })}
                />
              </label>
              <label>Tipo de dano
                <input
                  required
                  maxLength={80}
                  value={weaponValue.damageType}
                  onChange={(event) => setProperty('weapon', {
                    status: 'CONFIGURED',
                    value: { ...weaponValue, damageType: event.target.value },
                  })}
                />
              </label>
              <label>Alcance
                <select
                  value={weaponValue.range}
                  onChange={(event) => setProperty('weapon', {
                    status: 'CONFIGURED',
                    value: { ...weaponValue, range: event.target.value as 'ENGAGED' | 'NEAR' | 'FAR' },
                  })}
                >
                  <option value="ENGAGED">Engajado</option>
                  <option value="NEAR">Perto</option>
                  <option value="FAR">Longe</option>
                </select>
              </label>
              <div>
                <strong>Tipo de munição exigido</strong>
                <StatusSelect
                  label="Estado do tipo de munição"
                  status={weaponValue.ammunitionType.status}
                  allowNotApplicable
                  onChange={(status) => setProperty('weapon', {
                    status: 'CONFIGURED',
                    value: {
                      ...weaponValue,
                      ammunitionType: propertyWithStatus(
                        weaponValue.ammunitionType,
                        status,
                        '',
                      ),
                    },
                  })}
                />
                {weaponValue.ammunitionType.status === 'CONFIGURED' && (
                  <input
                    required
                    maxLength={80}
                    value={weaponValue.ammunitionType.value}
                    onChange={(event) => setProperty('weapon', {
                      status: 'CONFIGURED',
                      value: {
                        ...weaponValue,
                        ammunitionType: { status: 'CONFIGURED', value: event.target.value },
                      },
                    })}
                  />
                )}
              </div>
            </>
          )}
        </fieldset>
      )}

      {showProtection && (
        <fieldset>
          <legend>Armadura e escudo</legend>
          {configuredOrStatus('Estado da proteção', value.protection, 'protection', {
            defenseExpression: '',
            protectionType: '',
            protectedRegions: { status: 'PENDING' },
          })}
          {protectionValue && (
            <>
              <label>Expressão de defesa (NdM)
                <input
                  required
                  pattern="[1-9][0-9]*d[1-9][0-9]*"
                  value={protectionValue.defenseExpression}
                  onChange={(event) => setProperty('protection', {
                    status: 'CONFIGURED',
                    value: { ...protectionValue, defenseExpression: event.target.value },
                  })}
                />
              </label>
              <label>Tipo de proteção
                <input
                  required
                  maxLength={80}
                  value={protectionValue.protectionType}
                  onChange={(event) => setProperty('protection', {
                    status: 'CONFIGURED',
                    value: { ...protectionValue, protectionType: event.target.value },
                  })}
                />
              </label>
              <div>
                <strong>Regiões protegidas</strong>
                <StatusSelect
                  label="Estado das regiões protegidas"
                  status={protectionValue.protectedRegions.status}
                  allowNotApplicable
                  onChange={(status) => setProperty('protection', {
                    status: 'CONFIGURED',
                    value: {
                      ...protectionValue,
                      protectedRegions: propertyWithStatus(
                        protectionValue.protectedRegions,
                        status,
                        [],
                      ),
                    },
                  })}
                />
                {protectionValue.protectedRegions.status === 'CONFIGURED' && (
                  <select
                    multiple
                    value={protectionValue.protectedRegions.value}
                    onChange={(event) => setProperty('protection', {
                      status: 'CONFIGURED',
                      value: {
                        ...protectionValue,
                        protectedRegions: {
                          status: 'CONFIGURED',
                          value: Array.from(event.currentTarget.selectedOptions, (option) => option.value as BodyRegion),
                        },
                      },
                    })}
                  >
                    {bodyRegions.map((region) => <option key={region} value={region}>{region}</option>)}
                  </select>
                )}
              </div>
            </>
          )}
        </fieldset>
      )}

      {showAmmunition && (
        <fieldset>
          <legend>Munição</legend>
          {configuredOrStatus('Estado da munição', value.ammunition, 'ammunition', {
            ammunitionType: '',
            capacity: 1,
          })}
          {ammunitionValue && (
            <>
              <label>Tipo de munição
                <input
                  required
                  maxLength={80}
                  value={ammunitionValue.ammunitionType}
                  onChange={(event) => setProperty('ammunition', {
                    status: 'CONFIGURED',
                    value: { ...ammunitionValue, ammunitionType: event.target.value },
                  })}
                />
              </label>
              <label>Capacidade
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={ammunitionValue.capacity}
                  onChange={(event) => setProperty('ammunition', {
                    status: 'CONFIGURED',
                    value: { ...ammunitionValue, capacity: Number(event.target.value) },
                  })}
                />
              </label>
            </>
          )}
        </fieldset>
      )}

      {showDurability && (
        <fieldset>
          <legend>Durabilidade</legend>
          {configuredOrStatus('Estado da durabilidade', value.durability, 'durability', {
            maximum: 1,
            lossPerUse: 1,
          } satisfies DurabilityMechanics)}
          {durabilityValue && (
            <>
              <label>Durabilidade máxima
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={durabilityValue.maximum}
                  onChange={(event) => setProperty('durability', {
                    status: 'CONFIGURED',
                    value: { ...durabilityValue, maximum: Number(event.target.value) },
                  })}
                />
              </label>
              <label>Perda por uso
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={durabilityValue.lossPerUse}
                  onChange={(event) => setProperty('durability', {
                    status: 'CONFIGURED',
                    value: { ...durabilityValue, lossPerUse: Number(event.target.value) },
                  })}
                />
              </label>
            </>
          )}
        </fieldset>
      )}

      {showEffects && (
        <fieldset>
          <legend>Efeitos consumíveis suportados</legend>
          {configuredOrStatus('Estado dos efeitos', value.effects, 'effects', [])}
          {effectsValue && (
            <>
              {effectsValue.map((effect, index) => (
                <div className="catalog-mechanic-row" key={`effect-${index}`}>
                  <select
                    aria-label={`Tipo do efeito ${index + 1}`}
                    value={effect.kind}
                    onChange={(event) => updateEffect(index, createEffect(event.target.value as ItemEffect['kind']), value, setProperty)}
                  >
                    <option value="RESTORE_HP">Restaurar vida</option>
                    <option value="RESTORE_HUNGER">Restaurar saciedade</option>
                    <option value="RESTORE_THIRST">Restaurar hidratação</option>
                    <option value="TEMPORARY_MODIFIER">Modificador temporário</option>
                  </select>
                  {effect.kind === 'TEMPORARY_MODIFIER' ? (
                    <>
                      <input
                        aria-label={`Alvo do efeito ${index + 1}`}
                        maxLength={80}
                        required
                        value={effect.target}
                        onChange={(event) => updateEffect(index, {
                          ...effect,
                          target: event.target.value,
                        }, value, setProperty)}
                      />
                      <label>Valor
                        <input
                          type="number"
                          step="1"
                          value={effect.amount}
                          onChange={(event) => updateEffect(index, {
                            ...effect,
                            amount: Number(event.target.value),
                          }, value, setProperty)}
                        />
                      </label>
                      <label>Duração (min)
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={effect.durationMinutes}
                          onChange={(event) => updateEffect(index, {
                            ...effect,
                            durationMinutes: Number(event.target.value),
                          }, value, setProperty)}
                        />
                      </label>
                    </>
                  ) : (
                    <label>Quantidade
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={effect.amount}
                        onChange={(event) => updateEffect(index, {
                          ...effect,
                          amount: Number(event.target.value),
                        }, value, setProperty)}
                      />
                    </label>
                  )}
                  <button type="button" onClick={() => setProperty('effects', {
                    status: 'CONFIGURED',
                    value: value.effects.status === 'CONFIGURED'
                      ? value.effects.value.filter((_entry, entryIndex) => entryIndex !== index)
                      : [],
                  })}>Remover efeito</button>
                </div>
              ))}
              <button type="button" onClick={() => setProperty('effects', {
                status: 'CONFIGURED',
                value: [...effectsValue, { kind: 'RESTORE_HP', amount: 1 }],
              })}>Adicionar efeito</button>
            </>
          )}
        </fieldset>
      )}

      {showStorage && (
        <fieldset>
          <legend>Armazenamento e capacidade</legend>
          {configuredOrStatus('Estado do armazenamento', value.storage, 'storage', {
            maximumWeightGrams: 0,
            maximumVolumeMilliliters: 0,
            liquidCapacityMilliliters: 0,
          } satisfies StorageMechanics)}
          {storageValue && (
            <>
              <label>Peso máximo (g)
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={storageValue.maximumWeightGrams}
                  onChange={(event) => setProperty('storage', {
                    status: 'CONFIGURED',
                    value: { ...storageValue, maximumWeightGrams: Number(event.target.value) },
                  })}
                />
              </label>
              <label>Volume máximo (ml)
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={storageValue.maximumVolumeMilliliters}
                  onChange={(event) => setProperty('storage', {
                    status: 'CONFIGURED',
                    value: { ...storageValue, maximumVolumeMilliliters: Number(event.target.value) },
                  })}
                />
              </label>
              <label>Capacidade de líquido (ml)
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={storageValue.liquidCapacityMilliliters}
                  onChange={(event) => setProperty('storage', {
                    status: 'CONFIGURED',
                    value: { ...storageValue, liquidCapacityMilliliters: Number(event.target.value) },
                  })}
                />
              </label>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}

function StatusSelect({
  label,
  status,
  allowNotApplicable,
  onChange,
}: {
  label: string;
  status: PropertyStatus;
  allowNotApplicable: boolean;
  onChange: (status: PropertyStatus) => void;
}) {
  return (
    <label>{label}
      <select value={status} onChange={(event) => onChange(event.target.value as PropertyStatus)}>
        <option value="PENDING">Pendente</option>
        {allowNotApplicable && <option value="NOT_APPLICABLE">Não aplicável</option>}
        <option value="CONFIGURED">Configurado</option>
      </select>
    </label>
  );
}

function propertyWithStatus<T>(
  current: MechanicalProperty<T>,
  status: PropertyStatus,
  initialValue: T,
): MechanicalProperty<T> {
  if (status === 'PENDING') return { status };
  if (status === 'NOT_APPLICABLE') return { status };
  return {
    status,
    value: current.status === 'CONFIGURED' ? current.value : initialValue,
  };
}

function updateRequirement(
  index: number,
  next: ItemRequirement,
  mechanics: ItemMechanics,
  setProperty: <K extends keyof ItemMechanics>(key: K, property: ItemMechanics[K]) => void,
): void {
  if (mechanics.requirements.status !== 'CONFIGURED') return;
  const requirements = [...mechanics.requirements.value];
  requirements[index] = next;
  setProperty('requirements', { status: 'CONFIGURED', value: requirements });
}

function createEffect(kind: ItemEffect['kind']): ItemEffect {
  if (kind === 'TEMPORARY_MODIFIER') {
    return { kind, target: '', amount: 1, durationMinutes: 1 };
  }
  return { kind, amount: 1 };
}

function updateEffect(
  index: number,
  next: ItemEffect,
  mechanics: ItemMechanics,
  setProperty: <K extends keyof ItemMechanics>(key: K, property: ItemMechanics[K]) => void,
): void {
  if (mechanics.effects.status !== 'CONFIGURED') return;
  const effects = [...mechanics.effects.value];
  effects[index] = next;
  setProperty('effects', { status: 'CONFIGURED', value: effects });
}
