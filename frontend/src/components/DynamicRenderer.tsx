import type { RestaurantCard } from "../types/chat";
import Icon from "./Icon";

export default function DynamicRenderer({
  component,
}: {
  component: RestaurantCard;
}) {
  if (component.component !== "restaurant_card") return null;
  return (
    <aside className="restaurant-card" aria-label="Restaurant recommendation">
      <div className="restaurant-art" aria-hidden="true">
        <span>🍝</span>
        <span className="restaurant-tag">A taste of Italy</span>
      </div>
      <div className="restaurant-details">
        <span className="eyebrow">
          {component.props.cuisine} CUISINE · SAMPLE CARD
        </span>
        <h3>{component.props.name}</h3>
        <p>{component.props.description}</p>
        <span className="card-note">
          <Icon name="leaf" size={14} /> Served right in the conversation
        </span>
      </div>
    </aside>
  );
}
