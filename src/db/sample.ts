import { change, newContainer, newInstance, newItem } from './ops';
import type { Container, FieldValue, Item } from './schema';
import { done } from '../state';

/** Adds a small example household so the app can be explored. Undoable in one step. */
export async function loadSampleData() {
  const C = (parent: Container | null, name: string, typeId: string | null, values: Record<string, FieldValue> = {}) => {
    const c = newContainer(parent?.id ?? null, name, typeId);
    c.values = values;
    return c;
  };
  const home = C(null, 'Home', 'ctype-property', { address: '12 Maple Street', insurer: 'Acme Mutual', policyNumber: 'HO-4471-22' });
  const garage = C(home, 'Garage', 'ctype-room');
  const workshop = C(garage, 'Workshop', 'ctype-area');
  const toolsBin = C(workshop, 'Tools Bin', 'ctype-bin', { label: 'T-1', binColor: 'Red' });
  const living = C(home, 'Living Room', 'ctype-room', { floor: '1' });
  const office = C(home, 'Office', 'ctype-room', { floor: '2' });
  const closet = C(home, 'Primary Closet', 'ctype-closet');
  const car = C(null, 'Family SUV', 'ctype-vehicle', { vin: '1HGCM82633A004352', plate: 'RMB 204', year: 2021 });
  const containers = [home, garage, workshop, toolsBin, living, office, closet, car];

  const day = 86_400_000;
  const I = (where: Container, values: Record<string, FieldValue>, units: Record<string, FieldValue>[], ageDays: number): Item => {
    const it = newItem(where.id);
    it.values = values;
    it.instances = units.map((u) => ({ ...newInstance(where.id), values: u }));
    it.createdAt = Date.now() - ageDays * day;
    return it;
  };
  const items = [
    I(toolsBin, { name: 'Cordless Drill', brand: 'DeWalt', model: 'DCD771C2', category: 'Tools & Hardware', shortDescription: '20V MAX drill/driver kit', upc: '885911264465' },
      [{ serialNumber: 'DW-55821', condition: 'Good', purchaseDate: '2021-05-14', purchasePrice: 99, replacementCost: 129, vendor: 'Home Depot' }], 40),
    I(toolsBin, { name: 'Socket Set', brand: 'Craftsman', model: 'CMMT12024', category: 'Tools & Hardware' },
      [{ condition: 'Like new', purchasePrice: 89.99, vendor: 'Lowe’s' }], 30),
    I(workshop, { name: 'Table Saw', brand: 'SawStop', model: 'CNS175-TGP36', category: 'Tools & Hardware' },
      [{ serialNumber: 'SS-901233', condition: 'Good', purchaseDate: '2020-11-02', purchasePrice: 1899, replacementCost: 2199, vendor: 'Woodcraft', warrantyExpires: '2027-11-02' }], 25),
    I(living, { name: 'OLED TV', brand: 'LG', model: 'OLED65C3PUA', category: 'Electronics', shortDescription: '65" 4K OLED' },
      [{ serialNumber: '305KRQX4H112', condition: 'Like new', purchaseDate: '2023-11-24', purchasePrice: 1796.99, replacementCost: 1599, vendor: 'Best Buy' }], 12),
    I(living, { name: 'Sofa', brand: 'Article', model: 'Sven', category: 'Furniture', color: 'Charme Tan leather' },
      [{ condition: 'Good', purchaseDate: '2019-03-10', purchasePrice: 1899, replacementCost: 2199 }], 8),
    I(office, { name: 'Laptop', brand: 'Apple', model: 'MacBook Pro 14" M3', category: 'Electronics' },
      [{ serialNumber: 'C02XL0GHJGH5', assetNumber: 'IT-0042', condition: 'Good', purchaseDate: '2024-01-15', purchasePrice: 1999, vendor: 'Apple Store' }], 3),
    I(office, { name: 'Monitor', brand: 'Dell', model: 'U2723QE', category: 'Electronics', shortDescription: '27" 4K USB-C' },
      [
        { serialNumber: 'CN-0F7J8K-001', condition: 'Like new', purchasePrice: 579.99 },
        { serialNumber: 'CN-0F7J8K-002', condition: 'Good', purchasePrice: 529.99, conditionNote: 'Small scratch on bezel' },
      ], 2),
    I(closet, { name: 'Wool Overcoat', brand: 'J.Crew', category: 'Clothing & Accessories', color: 'Charcoal' },
      [{ size: 'M', condition: 'Good', purchasePrice: 348 }], 1),
    I(car, { name: 'Roadside Emergency Kit', category: 'Vehicles & Parts' }, [{ condition: 'New', purchasePrice: 59.99 }], 0),
  ];
  // Archived example
  const bike = I(garage, { name: 'Mountain Bike', brand: 'Trek', model: 'Marlin 5', category: 'Sports & Fitness' }, [{ serialNumber: 'WTU123C4567', purchasePrice: 629.99 }], 60);
  bike.instances[0] = {
    ...bike.instances[0],
    status: 'sold',
    archivedAt: Date.now() - 5 * day,
    archivedFromContainerId: garage.id,
    archivedFromPath: 'Home › Garage',
    archiveNote: 'Sold to neighbor for $350',
    containerId: null,
  };
  items.push(bike);

  await change('Add sample data', async (w) => {
    for (const c of containers) await w.put('containers', c);
    // createdAt is preset (staggered) so "recently added" sorting is meaningful.
    for (const it of items) await w.put('items', it);
  });
  done('Sample data added');
}
