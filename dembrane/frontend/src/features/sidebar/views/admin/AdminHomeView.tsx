import {
	Buildings,
	ChartBar,
	Coins,
	CreditCard,
	Gauge,
	GraduationCap,
	Handshake,
	Lifebuoy,
	ThumbsUp,
} from "@phosphor-icons/react";
import { BackButton } from "../../primitives/BackButton";
import { NavItem } from "../../primitives/NavItem";

export const AdminHomeView = () => {
	return (
		<nav className="flex flex-col gap-0.5 p-1.5">
			<BackButton to="/" label="Admin dashboard" center />
			<NavItem
				to="/admin/usage-and-billing"
				label="Usage and billing"
				icon={ChartBar}
			/>
			<NavItem to="/admin/payments" label="Payments" icon={CreditCard} />
			<NavItem to="/admin/accounts" label="Accounts" icon={Buildings} />
			<NavItem to="/admin/support" label="Support" icon={Lifebuoy} />
			<NavItem to="/admin/training" label="Training" icon={GraduationCap} />
			<NavItem
				to="/admin/free-tier-limits"
				label="Free tier limits"
				icon={Gauge}
			/>
			<NavItem to="/admin/ai-costs" label="AI costs" icon={Coins} />
			<NavItem
				to="/admin/response-feedback"
				label="Response feedback"
				icon={ThumbsUp}
			/>
			<NavItem
				to="/admin/partners"
				label="Partners"
				icon={Handshake}
				disabled
				badge="Soon"
			/>
		</nav>
	);
};
